'use server';

import { z } from 'zod';
import { createHash } from 'node:crypto';
import { revalidatePath } from 'next/cache';
import { isRootUser, requireUser } from '@/lib/auth/guards';
import { membershipsRepo } from '@/lib/db/repositories/memberships.repo';
import { messagingRepo, type AttachmentDraft } from '@/lib/db/repositories/messaging.repo';
import { can, rolesOf } from '@/lib/rbac';
import { Permission } from '@/lib/rbac';
import { messagingThrottle } from '@/lib/auth/throttle';
import { newId } from '@/lib/ids';
import {
  ATTACHMENT_TOTAL_LIMIT,
  MAX_ATTACHMENTS_PER_MESSAGE,
  MAX_AUDIO_DURATION_MS,
  deleteAttachmentBytes,
  validateAttachment,
  writeAttachmentBytes,
} from '@/lib/messaging/attachments';
import type {
  Channel,
  EmojiCategory,
  MessageRevision,
  Role,
  StoreMessageEmoji,
  StoreQuickReply,
} from '@/lib/types';

const bodySchema = z.string().trim().max(4000, 'Messages must be 4,000 characters or less.');
const emojiSchema = z.string().trim().min(1).max(12);
const emojiCategorySchema = z.enum(['quick', 'celebrate', 'ops']);
const emojiLabelSchema = z.string().trim().max(40, 'Emoji label must be 40 characters or less.');
const quickReplyTitleSchema = z.string().trim().min(1, 'Enter a short label.').max(60, 'Label must be 60 characters or less.');
const quickReplyBodySchema = z.string().trim().min(1, 'Enter a quick response message.').max(500, 'Quick response must be 500 characters or less.');

/** Which post permission a channel demands for a top-level or threaded post. */
function requiredPermission(channel: Channel, parentId: string | null): (typeof Permission)[keyof typeof Permission] {
  if (channel.kind === 'direct') return Permission.MessagingRead;
  if (channel.kind === 'announcement' && !parentId) return Permission.MessagingAnnouncement;
  return Permission.MessagingWrite;
}

type ActionResult = { ok: true } | { ok: false; error: string };

/** Browsers send these as strings; ignore anything not a positive integer. */
function parseDimension(value: FormDataEntryValue | undefined): number | null {
  const raw = Number(value ?? '');
  if (!Number.isFinite(raw) || raw <= 0) return null;
  return Math.min(Math.round(raw), 20000);
}

async function context() {
  const session = await requireUser();
  if (!session.userId || !session.activeStoreId) return null;
  const membership = membershipsRepo.activeRole(session.userId, session.activeStoreId);
  const root = await isRootUser(session);
  if (!membership && !root) return null;
  const roles: Role[] = root ? ['ROOT_ADMIN'] : rolesOf(membership);
  return { session, userId: session.userId, storeId: session.activeStoreId, roles };
}

export async function startDirectConversation(targetUserId: string): Promise<ActionResult & { channelId?: string }> {
  const ctx = await context();
  if (!ctx) return { ok: false, error: 'Unauthorized' };
  if (!can(ctx.roles, Permission.MessagingDirect)) return { ok: false, error: 'Only managers can start direct conversations.' };
  const target = z.string().min(1).safeParse(targetUserId);
  if (!target.success || target.data === ctx.userId) return { ok: false, error: 'Choose another active store member.' };
  if (!membershipsRepo.activeRole(target.data, ctx.storeId)) return { ok: false, error: 'That person is not an active member of this store.' };
  try {
    const channel = messagingRepo.createDirectConversation(ctx.storeId, ctx.userId, target.data);
    revalidatePath('/messages');
    return { ok: true, channelId: channel.id };
  } catch (error) {
    return { ok: false, error: (error as Error).message };
  }
}

const channelSchema = z.object({
  name: z.string().trim().min(2, 'Channel name must be at least 2 characters.').max(48),
  description: z.string().trim().max(160).optional().default(''),
});

export async function createChannel(input: {
  name: string;
  description?: string;
}): Promise<ActionResult & { channelId?: string }> {
  const ctx = await context();
  if (!ctx) return { ok: false, error: 'Unauthorized' };
  if (!can(ctx.roles, Permission.MessagingModerate)) {
    return { ok: false, error: 'Only managers can create store channels.' };
  }
  const parsed = channelSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0].message };
  try {
    const channel = messagingRepo.createChannel(ctx.storeId, {
      name: parsed.data.name,
      description: parsed.data.description,
      createdById: ctx.userId,
    });
    revalidatePath('/messages');
    return { ok: true, channelId: channel.id };
  } catch (error) {
    return { ok: false, error: (error as Error).message };
  }
}

export async function deleteChannel(channelId: string): Promise<ActionResult> {
  const ctx = await context();
  if (!ctx) return { ok: false, error: 'Unauthorized' };
  if (!can(ctx.roles, Permission.MessagingModerate)) {
    return { ok: false, error: 'Only managers can archive custom channels.' };
  }
  try {
    const ok = messagingRepo.deleteChannel(ctx.storeId, channelId, ctx.userId);
    if (!ok) return { ok: false, error: 'Channel not found.' };
    revalidatePath('/messages');
    return { ok: true };
  } catch (error) {
    return { ok: false, error: (error as Error).message };
  }
}

export async function sendMessage(input: {
  channelId: string;
  body: string;
  parentId?: string | null;
}): Promise<ActionResult> {
  const ctx = await context();
  if (!ctx) return { ok: false, error: 'Unauthorized' };
  const parsed = bodySchema.safeParse(input.body);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0].message };

  const channel = messagingRepo.byId(ctx.storeId, input.channelId);
  if (!channel) return { ok: false, error: 'Channel not found.' };
  if (channel.kind === 'direct' && !messagingRepo.isParticipant(ctx.storeId, channel.id, ctx.userId)) {
    return { ok: false, error: 'You are not a participant in this conversation.' };
  }
  let parentId: string | null = input.parentId ?? null;
  if (parentId) {
    const parent = messagingRepo.byIdMessage(ctx.storeId, parentId, ctx.userId);
    if (!parent || parent.channelId !== channel.id) return { ok: false, error: 'Thread not found.' };
  }

  if (!parsed.data) return { ok: false, error: 'Message cannot be empty.' };

  // Announcements are manager-controlled top-level posts. Replies remain open
  // to the store team so staff can ask clarifying operational questions.
  if (!can(ctx.roles, requiredPermission(channel, parentId))) return { ok: false, error: 'You do not have permission to post here.' };
  if (!messagingThrottle(`${ctx.storeId}:${ctx.userId}`).allowed) return { ok: false, error: 'You are sending messages too quickly. Please try again in a moment.' };

  try {
    messagingRepo.createMessage({
      storeId: ctx.storeId,
      channelId: channel.id,
      authorId: ctx.userId,
      body: parsed.data,
      parentId,
      requiresAck: channel.kind === 'announcement' && !parentId,
    });
    revalidatePath('/messages');
    return { ok: true };
  } catch (error) {
    return { ok: false, error: (error as Error).message };
  }
}

/**
 * Post a message that may carry files. Files arrive via FormData because server
 * actions can only stream `File` objects through multipart payloads. Text-only
 * posts may still use `sendMessage`; this path is used whenever media is present.
 */
export async function sendMessageWithAttachments(formData: FormData): Promise<ActionResult> {
  const ctx = await context();
  if (!ctx) return { ok: false, error: 'Unauthorized' };

  const channelId = String(formData.get('channelId') ?? '');
  const parentIdRaw = formData.get('parentId');
  const parentId = parentIdRaw ? String(parentIdRaw) : null;
  const files = formData.getAll('files').filter((entry): entry is File => entry instanceof File && entry.size > 0);
  const durationValues = formData.getAll('durationMs');
  const widthValues = formData.getAll('width');
  const heightValues = formData.getAll('height');

  const parsed = bodySchema.safeParse(String(formData.get('body') ?? ''));
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0].message };
  const body = parsed.data;
  if (!body && files.length === 0) return { ok: false, error: 'Add a message or an attachment.' };
  if (files.length > MAX_ATTACHMENTS_PER_MESSAGE) {
    return { ok: false, error: `You can attach up to ${MAX_ATTACHMENTS_PER_MESSAGE} files per message.` };
  }

  const channel = messagingRepo.byId(ctx.storeId, channelId);
  if (!channel) return { ok: false, error: 'Channel not found.' };
  if (channel.kind === 'direct' && !messagingRepo.isParticipant(ctx.storeId, channel.id, ctx.userId)) {
    return { ok: false, error: 'You are not a participant in this conversation.' };
  }
  if (parentId) {
    const parent = messagingRepo.byIdMessage(ctx.storeId, parentId, ctx.userId);
    if (!parent || parent.channelId !== channel.id) return { ok: false, error: 'Thread not found.' };
  }
  if (!can(ctx.roles, requiredPermission(channel, parentId))) return { ok: false, error: 'You do not have permission to post here.' };
  if (!messagingThrottle(`${ctx.storeId}:${ctx.userId}`).allowed) return { ok: false, error: 'You are sending messages too quickly. Please try again in a moment.' };

  // Persist bytes first, then record metadata. Any early failure rewinds the
  // files already written so a rejected upload never leaves debris on disk.
  const drafts: AttachmentDraft[] = [];
  const cleanup = () => {
    for (const draft of drafts) deleteAttachmentBytes(draft.storageKey);
  };
  let totalBytes = 0;
  for (let index = 0; index < files.length; index++) {
    const file = files[index];
    const validation = validateAttachment({ mimeType: file.type, fileName: file.name, byteSize: file.size });
    if (!validation.ok) {
      cleanup();
      return { ok: false, error: validation.error };
    }
    totalBytes += file.size;
    if (totalBytes > ATTACHMENT_TOTAL_LIMIT) {
      cleanup();
      return { ok: false, error: `Attachments exceed the ${Math.round(ATTACHMENT_TOTAL_LIMIT / (1024 * 1024))} MB per-message limit.` };
    }
    const bytes = Buffer.from(await file.arrayBuffer());
    const id = newId();
    const storageKey = writeAttachmentBytes(ctx.storeId, id, bytes);
    const rawDuration = Number(durationValues[index] ?? '');
    const durationMs = Number.isFinite(rawDuration) && rawDuration > 0
      ? Math.min(Math.round(rawDuration), MAX_AUDIO_DURATION_MS)
      : null;
    drafts.push({
      id,
      kind: validation.kind,
      mimeType: file.type || 'application/octet-stream',
      fileName: file.name || 'attachment',
      byteSize: file.size,
      durationMs,
      // Dimensions are captured in the browser for images so the server can
      // reserve layout space; they are absent for every other kind.
      width: parseDimension(widthValues[index]),
      height: parseDimension(heightValues[index]),
      storageKey,
      checksum: createHash('sha256').update(bytes).digest('hex'),
    });
  }

  try {
    messagingRepo.createMessageWithAttachments({
      storeId: ctx.storeId,
      channelId: channel.id,
      authorId: ctx.userId,
      body,
      parentId,
      requiresAck: channel.kind === 'announcement' && !parentId,
      attachments: drafts,
    });
    revalidatePath('/messages');
    return { ok: true };
  } catch (error) {
    cleanup();
    return { ok: false, error: (error as Error).message };
  }
}

/** Remove one attachment from a message the actor owns or moderates. */
export async function deleteAttachment(attachmentId: string): Promise<ActionResult> {
  const ctx = await context();
  if (!ctx) return { ok: false, error: 'Unauthorized' };
  const attachment = messagingRepo.attachmentById(ctx.storeId, attachmentId);
  if (!attachment) return { ok: false, error: 'Attachment not found.' };
  const message = messagingRepo.byIdMessage(ctx.storeId, attachment.messageId, ctx.userId);
  if (!message) return { ok: false, error: 'Attachment not found.' };
  if (message.authorId !== ctx.userId && !can(ctx.roles, Permission.MessagingModerate)) {
    return { ok: false, error: 'You can only remove attachments from your own messages.' };
  }
  const removed = messagingRepo.deleteAttachment(ctx.storeId, attachmentId, ctx.userId);
  if (removed) deleteAttachmentBytes(removed.storageKey);
  revalidatePath('/messages');
  return { ok: true };
}

export async function editMessage(messageId: string, body: string): Promise<ActionResult> {
  const ctx = await context();
  if (!ctx) return { ok: false, error: 'Unauthorized' };
  const parsed = bodySchema.safeParse(body);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0].message };
  const message = messagingRepo.byIdMessage(ctx.storeId, messageId, ctx.userId);
  if (!message) return { ok: false, error: 'Message not found.' };
  const channel = messagingRepo.byId(ctx.storeId, message.channelId);
  if (channel?.kind === 'direct' && !messagingRepo.isParticipant(ctx.storeId, channel.id, ctx.userId)) return { ok: false, error: 'Message not found.' };
  if (message.authorId !== ctx.userId) {
    return { ok: false, error: 'Only the original author may edit a message. Managers and admins cannot alter another user\'s text.' };
  }
  try {
    messagingRepo.editMessage(ctx.storeId, messageId, parsed.data, ctx.userId);
  } catch (error) {
    return { ok: false, error: (error as Error).message };
  }
  revalidatePath('/messages');
  return { ok: true };
}

export async function getMessageRevisions(messageId: string): Promise<ActionResult & { revisions?: MessageRevision[] }> {
  const ctx = await context();
  if (!ctx) return { ok: false, error: 'Unauthorized' };
  const message = messagingRepo.byIdMessage(ctx.storeId, messageId, ctx.userId);
  if (!message) return { ok: false, error: 'Message not found.' };
  if (message.authorId !== ctx.userId && !can(ctx.roles, Permission.MessagingAudit)) {
    return { ok: false, error: 'You do not have permission to view this message history.' };
  }
  return { ok: true, revisions: messagingRepo.listRevisions(ctx.storeId, messageId) };
}

export async function deleteMessage(messageId: string): Promise<ActionResult> {
  const ctx = await context();
  if (!ctx) return { ok: false, error: 'Unauthorized' };
  const message = messagingRepo.byIdMessage(ctx.storeId, messageId, ctx.userId);
  if (!message) return { ok: false, error: 'Message not found.' };
  const channel = messagingRepo.byId(ctx.storeId, message.channelId);
  if (channel?.kind === 'direct' && !messagingRepo.isParticipant(ctx.storeId, channel.id, ctx.userId)) return { ok: false, error: 'Message not found.' };
  if (message.authorId !== ctx.userId && !can(ctx.roles, Permission.MessagingModerate)) {
    return { ok: false, error: 'You can only delete your own messages.' };
  }
  messagingRepo.deleteMessage(ctx.storeId, messageId, ctx.userId);
  revalidatePath('/messages');
  return { ok: true };
}

export async function toggleReaction(messageId: string, emoji: string): Promise<ActionResult> {
  const ctx = await context();
  if (!ctx) return { ok: false, error: 'Unauthorized' };
  const parsed = emojiSchema.safeParse(emoji);
  if (!parsed.success) return { ok: false, error: 'Invalid reaction.' };
  const message = messagingRepo.byIdMessage(ctx.storeId, messageId, ctx.userId);
  if (!message) return { ok: false, error: 'Message not found.' };
  const channel = messagingRepo.byId(ctx.storeId, message.channelId);
  if (channel?.kind === 'direct' && !messagingRepo.isParticipant(ctx.storeId, channel.id, ctx.userId)) return { ok: false, error: 'Message not found.' };
  if (!can(ctx.roles, channel?.kind === 'direct' ? Permission.MessagingRead : Permission.MessagingWrite)) return { ok: false, error: 'You do not have permission to react.' };
  messagingRepo.toggleReaction(ctx.storeId, messageId, ctx.userId, parsed.data);
  revalidatePath('/messages');
  return { ok: true };
}

export async function togglePin(messageId: string): Promise<ActionResult> {
  const ctx = await context();
  if (!ctx) return { ok: false, error: 'Unauthorized' };
  if (!can(ctx.roles, Permission.MessagingModerate)) return { ok: false, error: 'Only managers can pin messages.' };
  const message = messagingRepo.byIdMessage(ctx.storeId, messageId, ctx.userId);
  if (!message) return { ok: false, error: 'Message not found.' };
  const channel = messagingRepo.byId(ctx.storeId, message.channelId);
  if (channel?.kind === 'direct' && !messagingRepo.isParticipant(ctx.storeId, channel.id, ctx.userId)) return { ok: false, error: 'Message not found.' };
  messagingRepo.togglePin(ctx.storeId, messageId, ctx.userId);
  revalidatePath('/messages');
  return { ok: true };
}

export async function markChannelRead(channelId: string): Promise<ActionResult> {
  const ctx = await context();
  if (!ctx) return { ok: false, error: 'Unauthorized' };
  if (!can(ctx.roles, Permission.MessagingRead)) return { ok: false, error: 'Not allowed.' };
  const channel = messagingRepo.byId(ctx.storeId, channelId);
  if (!channel || (channel.kind === 'direct' && !messagingRepo.isParticipant(ctx.storeId, channelId, ctx.userId))) return { ok: false, error: 'Conversation not found.' };
  messagingRepo.markRead(ctx.storeId, channelId, ctx.userId);
  revalidatePath('/messages');
  return { ok: true };
}

export async function acknowledgeAnnouncement(messageId: string): Promise<ActionResult> {
  const ctx = await context();
  if (!ctx) return { ok: false, error: 'Unauthorized' };
  if (!can(ctx.roles, Permission.MessagingRead)) return { ok: false, error: 'Not allowed.' };
  const message = messagingRepo.byIdMessage(ctx.storeId, messageId, ctx.userId);
  const channel = message ? messagingRepo.byId(ctx.storeId, message.channelId) : undefined;
  if (!message || !message.requiresAck || channel?.kind !== 'announcement') return { ok: false, error: 'Announcement not found.' };
  messagingRepo.acknowledge(ctx.storeId, messageId, ctx.userId);
  revalidatePath('/messages');
  return { ok: true };
}

export async function createStoreEmojiAction(input: {
  emoji: string;
  label?: string;
  category?: EmojiCategory;
}): Promise<ActionResult & { item?: StoreMessageEmoji }> {
  const ctx = await context();
  if (!ctx) return { ok: false, error: 'Unauthorized' };
  if (!can(ctx.roles, Permission.MessagingCustomize)) {
    return { ok: false, error: 'You do not have permission to customize store emojis.' };
  }
  const parsed = z
    .object({
      emoji: emojiSchema,
      label: emojiLabelSchema.optional().default(''),
      category: emojiCategorySchema.optional().default('ops'),
    })
    .safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0].message };
  try {
    const item = messagingRepo.createStoreEmoji(ctx.storeId, {
      emoji: parsed.data.emoji,
      label: parsed.data.label,
      category: parsed.data.category,
      actorId: ctx.userId,
    });
    revalidatePath('/messages');
    return { ok: true, item };
  } catch (error) {
    return { ok: false, error: (error as Error).message };
  }
}

export async function updateStoreEmojiAction(
  emojiId: string,
  input: { emoji?: string; label?: string; category?: EmojiCategory },
): Promise<ActionResult & { item?: StoreMessageEmoji }> {
  const ctx = await context();
  if (!ctx) return { ok: false, error: 'Unauthorized' };
  if (!can(ctx.roles, Permission.MessagingCustomize)) {
    return { ok: false, error: 'You do not have permission to customize store emojis.' };
  }
  const parsedId = z.string().min(1).safeParse(emojiId);
  const parsed = z
    .object({
      emoji: emojiSchema.optional(),
      label: emojiLabelSchema.optional(),
      category: emojiCategorySchema.optional(),
    })
    .safeParse(input);
  if (!parsedId.success || !parsed.success) {
    return { ok: false, error: parsed.success ? 'Emoji not found.' : parsed.error.issues[0].message };
  }
  try {
    const item = messagingRepo.updateStoreEmoji(ctx.storeId, parsedId.data, {
      ...parsed.data,
      actorId: ctx.userId,
    });
    if (!item) return { ok: false, error: 'Emoji not found.' };
    revalidatePath('/messages');
    return { ok: true, item };
  } catch (error) {
    return { ok: false, error: (error as Error).message };
  }
}

export async function deleteStoreEmojiAction(emojiId: string): Promise<ActionResult> {
  const ctx = await context();
  if (!ctx) return { ok: false, error: 'Unauthorized' };
  if (!can(ctx.roles, Permission.MessagingCustomize)) {
    return { ok: false, error: 'You do not have permission to remove store emojis.' };
  }
  const parsedId = z.string().min(1).safeParse(emojiId);
  if (!parsedId.success) return { ok: false, error: 'Emoji not found.' };
  const ok = messagingRepo.deleteStoreEmoji(ctx.storeId, parsedId.data, ctx.userId);
  if (!ok) return { ok: false, error: 'Emoji not found.' };
  revalidatePath('/messages');
  return { ok: true };
}

export async function createQuickReplyAction(input: {
  title: string;
  body: string;
}): Promise<ActionResult & { item?: StoreQuickReply }> {
  const ctx = await context();
  if (!ctx) return { ok: false, error: 'Unauthorized' };
  if (!can(ctx.roles, Permission.MessagingCustomize)) {
    return { ok: false, error: 'You do not have permission to create quick responses.' };
  }
  const parsed = z
    .object({
      title: quickReplyTitleSchema,
      body: quickReplyBodySchema,
    })
    .safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0].message };
  try {
    const item = messagingRepo.createQuickReply(ctx.storeId, {
      title: parsed.data.title,
      body: parsed.data.body,
      actorId: ctx.userId,
    });
    revalidatePath('/messages');
    return { ok: true, item };
  } catch (error) {
    return { ok: false, error: (error as Error).message };
  }
}

export async function updateQuickReplyAction(
  replyId: string,
  input: { title: string; body: string },
): Promise<ActionResult & { item?: StoreQuickReply }> {
  const ctx = await context();
  if (!ctx) return { ok: false, error: 'Unauthorized' };
  if (!can(ctx.roles, Permission.MessagingCustomize)) {
    return { ok: false, error: 'You do not have permission to edit quick responses.' };
  }
  const parsedId = z.string().min(1).safeParse(replyId);
  const parsed = z
    .object({
      title: quickReplyTitleSchema,
      body: quickReplyBodySchema,
    })
    .safeParse(input);
  if (!parsedId.success || !parsed.success) {
    return { ok: false, error: parsed.success ? 'Quick response not found.' : parsed.error.issues[0].message };
  }
  try {
    const item = messagingRepo.updateQuickReply(ctx.storeId, parsedId.data, {
      title: parsed.data.title,
      body: parsed.data.body,
      actorId: ctx.userId,
    });
    if (!item) return { ok: false, error: 'Quick response not found.' };
    revalidatePath('/messages');
    return { ok: true, item };
  } catch (error) {
    return { ok: false, error: (error as Error).message };
  }
}

export async function deleteQuickReplyAction(replyId: string): Promise<ActionResult> {
  const ctx = await context();
  if (!ctx) return { ok: false, error: 'Unauthorized' };
  if (!can(ctx.roles, Permission.MessagingCustomize)) {
    return { ok: false, error: 'You do not have permission to delete quick responses.' };
  }
  const parsedId = z.string().min(1).safeParse(replyId);
  if (!parsedId.success) return { ok: false, error: 'Quick response not found.' };
  const ok = messagingRepo.deleteQuickReply(ctx.storeId, parsedId.data, ctx.userId);
  if (!ok) return { ok: false, error: 'Quick response not found.' };
  revalidatePath('/messages');
  return { ok: true };
}
