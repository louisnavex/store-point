/** Isolated smoke test for the store-scoped messaging primitives. */
import fs from 'node:fs';
import path from 'node:path';

const dbPath = path.resolve(process.cwd(), './data/messaging-test.db');
const uploadDir = path.resolve(process.cwd(), './data/messaging-test-uploads');
process.env.SQLITE_PATH = dbPath;
process.env.UPLOAD_DIR = uploadDir;
process.env.SESSION_PASSWORD = process.env.SESSION_PASSWORD ?? '12345678901234567890123456789012';
for (const suffix of ['', '-wal', '-shm']) {
  try { fs.unlinkSync(dbPath + suffix); } catch { /* already absent */ }
}
try { fs.rmSync(uploadDir, { recursive: true, force: true }); } catch { /* already absent */ }

import { closeDB, getDB } from '../src/lib/db/sqlite';
import { usersRepo } from '../src/lib/db/repositories/users.repo';
import { storesRepo } from '../src/lib/db/repositories/stores.repo';
import { membershipsRepo } from '../src/lib/db/repositories/memberships.repo';
import { messagingRepo } from '../src/lib/db/repositories/messaging.repo';
import { outboxRepo } from '../src/lib/db/repositories/outbox.repo';
import { notificationsRepo } from '../src/lib/db/repositories/notifications.repo';
import { globalAnnouncementsRepo } from '../src/lib/db/repositories/global-announcements.repo';
import { readAttachmentBytes, writeAttachmentBytes } from '../src/lib/messaging/attachments';
import { can, Permission } from '../src/lib/rbac';

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

function expectThrow(fn: () => unknown, message: string): void {
  let threw = false;
  try {
    fn();
  } catch {
    threw = true;
  }
  assert(threw, message);
}

async function main() {
  getDB();
  try {
    const owner = await usersRepo.create({ email: 'messaging-owner@example.com', name: 'Owner', password: 'TestPass!123', isRoot: true });
    const teammate = await usersRepo.create({ email: 'messaging-teammate@example.com', name: 'Teammate', password: 'TestPass!123' });
    const store = storesRepo.create({ slug: 'messaging-test', name: 'Messaging Test' });
    const otherStore = storesRepo.create({ slug: 'messaging-other', name: 'Other Store' });
    membershipsRepo.upsert(owner.id, store.id, 'ROOT_ADMIN');
    membershipsRepo.upsert(teammate.id, store.id, 'SALES_AGENT');
    membershipsRepo.upsert(owner.id, otherStore.id, 'ROOT_ADMIN');

    const channels = messagingRepo.ensureDefaultChannels(store.id, owner.id);
    assert(channels.length === 2, 'expected General and Announcements channels');
    const general = channels.find((channel) => channel.slug === 'general')!;
    const announcements = channels.find((channel) => channel.slug === 'announcements')!;
    const otherGeneral = messagingRepo.ensureDefaultChannels(otherStore.id, owner.id).find((channel) => channel.slug === 'general')!;

    const message = messagingRepo.createMessage({ storeId: store.id, channelId: general.id, authorId: owner.id, body: 'Stock count at 3pm' });
    assert(messagingRepo.listMessages(store.id, general.id).length === 1, 'message should be readable in its store');
    const edited = messagingRepo.editMessage(store.id, message.id, 'Stock count at 4pm', owner.id);
    assert(edited?.body === 'Stock count at 4pm', 'author should be able to edit an unseen message');
    let moderatorEditRejected = false;
    try {
      messagingRepo.editMessage(store.id, message.id, 'Unauthorised manager correction', teammate.id);
    } catch {
      moderatorEditRejected = true;
    }
    assert(moderatorEditRejected, 'another user must never edit the author\'s message');
    assert(messagingRepo.unreadSummary(store.id, teammate.id).total === 1, 'teammate should have one unread message');
    messagingRepo.markRead(store.id, general.id, teammate.id);
    assert(messagingRepo.unreadSummary(store.id, teammate.id).total === 0, 'read watermark should clear unread count');
    assert(messagingRepo.hasBeenSeenByOther(store.id, message.id, owner.id), 'read watermark should mark the message as seen');
    let seenEditRejected = false;
    try {
      messagingRepo.editMessage(store.id, message.id, 'Attempted post-read edit', owner.id);
    } catch {
      seenEditRejected = true;
    }
    assert(seenEditRejected, 'seen messages must be locked from editing');
    assert(getDB().prepare('SELECT COUNT(*) AS count FROM message_revisions WHERE messageId=?').get(message.id).count === 2, 'edits should preserve immutable revision history');

    const globalAnnouncement = globalAnnouncementsRepo.create({ title: 'Company-wide update', body: 'All stores should review the new policy.', priority: 'high', requiresAck: true, createdById: owner.id });
    assert(globalAnnouncementsRepo.activeForUser(teammate.id).some((item) => item.id === globalAnnouncement.id), 'global announcements should appear for store members');
    assert(globalAnnouncementsRepo.activeForUser(owner.id).some((item) => item.id === globalAnnouncement.id), 'global announcements should cross store memberships');
    globalAnnouncementsRepo.acknowledge(globalAnnouncement.id, teammate.id, store.id);
    assert(globalAnnouncementsRepo.acknowledgmentCount(globalAnnouncement.id) === 1, 'global acknowledgment should be tracked');
    const notifications = notificationsRepo.messagesSince(store.id, teammate.id, new Date(0).toISOString(), new Date(Date.now() + 1000).toISOString());
    assert(notifications.some((item) => item.kind === 'message' && item.href.includes(general.id)), 'new general messages should generate notifications');
    assert(notificationsRepo.globalSince(new Date(0).toISOString(), new Date(Date.now() + 1000).toISOString()).some((item) => item.kind === 'global_announcement'), 'global announcements should generate notifications');

    const reaction = messagingRepo.toggleReaction(store.id, message.id, teammate.id, '✅');
    assert(reaction?.reactions['✅']?.includes(teammate.id), 'reaction should be persisted');
    const announcement = messagingRepo.createMessage({ storeId: store.id, channelId: announcements.id, authorId: owner.id, body: 'Price update effective tomorrow', requiresAck: true });
    messagingRepo.acknowledge(store.id, announcement.id, teammate.id);
    assert(messagingRepo.hasAcknowledged(announcement.id, teammate.id), 'acknowledgment should be persisted');
    assert(messagingRepo.acknowledgmentCount(store.id, announcement.id) === 1, 'acknowledgment count should be scoped');
    const auditAfterAck = messagingRepo.auditForStore(store.id).length;
    messagingRepo.acknowledge(store.id, announcement.id, teammate.id);
    assert(messagingRepo.auditForStore(store.id).length === auditAfterAck, 'repeated acknowledgment must not duplicate audit records');

    const direct = messagingRepo.createDirectConversation(store.id, owner.id, teammate.id);
    assert(messagingRepo.listDirectConversations(store.id, owner.id).length === 1, 'manager should see the direct conversation');
    assert(messagingRepo.listDirectConversations(store.id, teammate.id).length === 1, 'employee should see the direct conversation');
    const directMessage = messagingRepo.createMessage({ storeId: store.id, channelId: direct.id, authorId: owner.id, body: 'Can we review tomorrow\'s stock plan?' });
    assert(messagingRepo.listMessages(store.id, direct.id, undefined, owner.id).some((item) => item.id === directMessage.id), 'direct message should be readable by participants');
    assert(messagingRepo.listMessages(store.id, direct.id, undefined, 'not-a-participant').length === 0, 'direct messages must not leak to non-participants');
    assert(messagingRepo.isParticipant(store.id, direct.id, teammate.id), 'employee should be a participant');
    const directReply = messagingRepo.createMessage({ storeId: store.id, channelId: direct.id, authorId: teammate.id, body: 'Yes, let\'s review it.', parentId: directMessage.id });
    assert(directReply.parentId === directMessage.id, 'direct participants should be able to reply in a thread');

    // Attachments: bytes round-trip, metadata is store-scoped, and every change
    // is audited / queued for Mongo sync.
    const attachmentId = '00000000-0000-7000-8000-000000000001';
    const bytes = Buffer.from('attachment-bytes');
    const storageKey = writeAttachmentBytes(store.id, attachmentId, bytes);
    const withAttachment = messagingRepo.createMessageWithAttachments({
      storeId: store.id,
      channelId: general.id,
      authorId: owner.id,
      body: '',
      attachments: [{ id: attachmentId, kind: 'image', mimeType: 'image/png', fileName: 'shelf.png', byteSize: bytes.byteLength, width: 800, height: 600, storageKey }],
    });
    assert(withAttachment.message.body === '', 'attachment-only messages may have an empty caption');
    assert(withAttachment.attachments.length === 1, 'message should persist its attachment metadata');
    assert(withAttachment.attachments[0].kind === 'image' && withAttachment.attachments[0].width === 800, 'attachment metadata should be preserved');
    const attachedMap = messagingRepo.attachmentsForMessages(store.id, [withAttachment.message.id]);
    assert((attachedMap.get(withAttachment.message.id) ?? []).length === 1, 'bulk attachment lookup should return the file');
    assert(readAttachmentBytes(storageKey)?.toString() === 'attachment-bytes', 'attachment bytes should round-trip from storage');
    assert(messagingRepo.attachmentById(otherStore.id, attachmentId) === undefined, 'attachments must not cross store boundaries');
    assert(messagingRepo.referencedAttachmentStorageKeys().has(storageKey), 'live attachments are referenced by the sweep source');
    const removedAttachment = messagingRepo.deleteAttachment(store.id, attachmentId, owner.id);
    assert(!!removedAttachment?.deletedAt, 'attachment should be soft-deleted');
    assert(!messagingRepo.referencedAttachmentStorageKeys().has(storageKey), 'soft-deleted attachments release their bytes to the sweep');
    assert(messagingRepo.attachmentsForMessage(store.id, withAttachment.message.id).length === 0, 'deleted attachments should disappear from listings');
    assert(messagingRepo.auditForStore(store.id).some((entry) => entry.action === 'attachment_added'), 'attachment upload should be audited');
    assert(messagingRepo.auditForStore(store.id).some((entry) => entry.action === 'attachment_removed'), 'attachment removal should be audited');
    assert(outboxRepo.pending(1000).some((row) => row.collection === 'MessageAttachment'), 'attachment metadata should enter the outbox');

    let rejected = false;
    try {
      messagingRepo.createMessage({ storeId: store.id, channelId: otherGeneral.id, authorId: owner.id, body: 'cross-store write' });
    } catch {
      rejected = true;
    }
    assert(rejected, 'cross-store channel writes must be rejected');

    // --- RBAC for store messaging customization -------------------------
    assert(can(['ROOT_ADMIN'], Permission.MessagingCustomize), 'root must customize store messaging');
    assert(can(['MANAGER'], Permission.MessagingCustomize), 'managers must customize store messaging');
    for (const role of ['INVENTORY', 'SALES_AGENT', 'VIEWER'] as const) {
      assert(!can([role], Permission.MessagingCustomize), `${role} must not customize store emojis/quick replies`);
    }

    // --- Multi-level nested replies (unlimited depth) -------------------
    const level1 = messagingRepo.createMessage({
      storeId: store.id,
      channelId: general.id,
      authorId: teammate.id,
      body: 'Reply depth 1',
      parentId: message.id,
    });
    const level2 = messagingRepo.createMessage({
      storeId: store.id,
      channelId: general.id,
      authorId: owner.id,
      body: 'Reply depth 2',
      parentId: level1.id,
    });
    const level3 = messagingRepo.createMessage({
      storeId: store.id,
      channelId: general.id,
      authorId: teammate.id,
      body: 'Reply depth 3',
      parentId: level2.id,
    });
    assert(level1.parentId === message.id && level2.parentId === level1.id && level3.parentId === level2.id, 'nested reply chain of arbitrary depth must persist parentId links');
    expectThrow(
      () =>
        messagingRepo.createMessage({
          storeId: store.id,
          channelId: announcements.id,
          authorId: owner.id,
          body: 'Cross-channel parent',
          parentId: level1.id,
        }),
      'replying across different channels must be rejected',
    );

    // --- Store custom emojis CRUD + isolation ---------------------------
    const emojiA = messagingRepo.createStoreEmoji(store.id, {
      emoji: '🛍️',
      label: 'Curbside pickup',
      category: 'ops',
      actorId: owner.id,
    });
    assert(messagingRepo.listStoreEmojis(store.id).some((e) => e.id === emojiA.id), 'created store emoji should list for its store');
    assert(messagingRepo.listStoreEmojis(otherStore.id).length === 0, 'store emojis must not leak across stores');
    expectThrow(
      () => messagingRepo.createStoreEmoji(store.id, { emoji: '🛍️', label: 'Duplicate', category: 'ops', actorId: owner.id }),
      'duplicate active store emoji must be rejected',
    );
    const updatedEmoji = messagingRepo.updateStoreEmoji(store.id, emojiA.id, {
      label: 'Express pickup',
      category: 'quick',
      actorId: owner.id,
    });
    assert(updatedEmoji?.label === 'Express pickup' && updatedEmoji?.category === 'quick', 'store emoji update should persist');
    assert(!messagingRepo.deleteStoreEmoji(otherStore.id, emojiA.id, owner.id), 'other stores cannot delete store emojis');
    assert(messagingRepo.deleteStoreEmoji(store.id, emojiA.id, owner.id), 'deleteStoreEmoji should succeed for owning store');
    assert(!messagingRepo.listStoreEmojis(store.id).some((e) => e.id === emojiA.id), 'deleted store emoji should disappear from list');

    // --- Quick responses default seeding + CRUD + no re-seed after delete -
    const seededReplies = messagingRepo.ensureDefaultQuickReplies(store.id, owner.id);
    assert(seededReplies.length === 5, 'ensureDefaultQuickReplies should seed 5 default templates');
    const firstReply = seededReplies[0]!;
    const updatedQuickReply = messagingRepo.updateQuickReply(store.id, firstReply.id, {
      title: 'Confirmed & packed',
      body: 'Confirmed and packed at register 2 ✅',
      actorId: owner.id,
    });
    assert(updatedQuickReply?.title === 'Confirmed & packed', 'quick reply update should persist');
    const customQuickReply = messagingRepo.createQuickReply(store.id, {
      title: 'Hold item',
      body: 'Holding item at customer service desk.',
      actorId: owner.id,
    });
    assert(messagingRepo.listQuickReplies(store.id).some((r) => r.id === customQuickReply.id), 'custom quick reply should appear');
    // Delete all quick replies and verify defaults are NOT resurrected on reload
    for (const r of messagingRepo.listQuickReplies(store.id)) {
      assert(messagingRepo.deleteQuickReply(store.id, r.id, owner.id), 'deleteQuickReply should succeed');
    }
    assert(messagingRepo.listQuickReplies(store.id).length === 0, 'all quick replies should be soft-deleted');
    assert(
      messagingRepo.ensureDefaultQuickReplies(store.id, owner.id).length === 0,
      'ensureDefaultQuickReplies must not re-seed defaults once a store has customized/deleted them',
    );

    const outboxCollections = new Set(outboxRepo.pending(1000).map((row) => row.collection));
    assert(outboxCollections.has('StoreMessageEmoji'), 'store emojis should enter the outbox');
    assert(outboxCollections.has('StoreQuickReply'), 'store quick replies should enter the outbox');
    const audits = messagingRepo.auditForStore(store.id, 50);
    assert(audits.some((entry) => entry.action === 'emoji_created'), 'emoji_created should be audited');
    assert(audits.some((entry) => entry.action === 'quick_reply_updated'), 'quick_reply_updated should be audited');
    assert(messagingRepo.auditForStore(store.id).length >= 4, 'message lifecycle should be auditable');
    assert(outboxRepo.pendingCount() > 0, 'messaging writes should enter the outbox');
    console.log('✓ messaging smoke test passed');
  } finally {
    closeDB();
    for (const suffix of ['', '-wal', '-shm']) {
      try { fs.unlinkSync(dbPath + suffix); } catch { /* already absent */ }
    }
    try { fs.rmSync(uploadDir, { recursive: true, force: true }); } catch { /* already absent */ }
  }
}

main().catch((error) => {
  console.error('✗ messaging smoke test failed:', error instanceof Error ? error.message : error);
  process.exit(1);
});
