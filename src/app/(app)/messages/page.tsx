import { redirect } from 'next/navigation';
import { requireActiveStore, can } from '@/lib/auth/guards';
import { Permission, primaryRole, rolesOf } from '@/lib/rbac';
import { usersRepo } from '@/lib/db/repositories/users.repo';
import { membershipsRepo } from '@/lib/db/repositories/memberships.repo';
import { messagingRepo } from '@/lib/db/repositories/messaging.repo';
import { PageHeader } from '@/components/ui/page-header';
import { Badge } from '@/components/ui/badge';
import { MessageSquare, ShieldCheck } from 'lucide-react';
import type { DirectTarget } from '@/lib/types';
import { MessagingWorkspace, type MessageView } from './messaging-workspace';

interface PageProps {
  searchParams: Promise<{ channel?: string; dm?: string; q?: string }>;
}

export default async function MessagesPage({ searchParams }: PageProps) {
  const sp = await searchParams;
  const { storeId, roles, session } = await requireActiveStore();
  if (!can(roles, Permission.MessagingRead)) redirect('/dashboard');
  const actorIsRoot = roles.includes('ROOT_ADMIN');
  const channels = messagingRepo.ensureDefaultChannels(storeId, session.userId!);
  const storeEmojis = messagingRepo.listStoreEmojis(storeId);
  const quickReplies = messagingRepo.ensureDefaultQuickReplies(storeId, session.userId!);
  const directConversations = messagingRepo.listDirectConversations(storeId, session.userId!);
  const selectedDirect = sp.dm ? directConversations.find((conversation) => conversation.channel.id === sp.dm) ?? null : null;
  const selected = selectedDirect?.channel ?? channels.find((channel) => channel.id === sp.channel) ?? channels.find((channel) => channel.slug === 'general') ?? channels[0];
  if (!selected) {
    return <div className="rounded-lg border p-8 text-center text-sm text-muted-foreground">Messaging is not ready yet.</div>;
  }

  const messages = messagingRepo.listMessages(storeId, selected.id, { search: sp.q }, session.userId!);
  const attachmentMap = messagingRepo.attachmentsForMessages(storeId, messages.map((message) => message.id));
  const directTargets: DirectTarget[] = can(roles, Permission.MessagingDirect)
    ? membershipsRepo.forStore(storeId)
        .filter((membership) => membership.userId !== session.userId)
        .filter((membership) => {
          const u = usersRepo.byId(membership.userId);
          return u ? (actorIsRoot || u.isRoot !== 1) : false;
        })
        .map((membership) => usersRepo.byId(membership.userId) ? {
          id: membership.userId,
          name: usersRepo.byId(membership.userId)!.name,
          email: usersRepo.byId(membership.userId)!.email,
          role: primaryRole(rolesOf(membership)),
        } : null)
        .filter((target): target is DirectTarget => !!target)
    : [];
  const messageViews: MessageView[] = messages.map((message) => {
    const author = usersRepo.byId(message.authorId);
    return {
      message,
      authorName: author?.name ?? 'Former team member',
      authorInitial: (author?.name ?? '?').slice(0, 1).toUpperCase(),
      acknowledged: message.requiresAck ? messagingRepo.hasAcknowledged(message.id, session.userId!) : false,
      seen: messagingRepo.hasBeenSeenByOther(storeId, message.id, session.userId!),
      acknowledgmentCount: message.requiresAck && can(roles, Permission.MessagingAudit) ? messagingRepo.acknowledgmentCount(storeId, message.id) : undefined,
      // storageKey stays server-side; clients address files by attachment id.
      attachments: (attachmentMap.get(message.id) ?? []).map((attachment) => ({
        id: attachment.id,
        kind: attachment.kind,
        mimeType: attachment.mimeType,
        fileName: attachment.fileName,
        byteSize: attachment.byteSize,
        durationMs: attachment.durationMs,
        width: attachment.width,
        height: attachment.height,
        url: `/api/messages/attachments/${attachment.id}`,
        downloadUrl: `/api/messages/attachments/${attachment.id}?download=1`,
      })),
    };
  });
  const unread = messagingRepo.unreadSummary(storeId, session.userId!);
  const previewsMap = messagingRepo.listChannelPreviews(storeId);
  const channelPreviews = Object.fromEntries(previewsMap.entries());
  // The messaging audit trail is root-admin only — store managers do not
  // see it. (The component itself is collapsed by default and expands on click.)
  const audit = actorIsRoot
    ? messagingRepo.auditForStore(storeId, 12).map((entry) => ({
        ...entry,
        actorName: usersRepo.byId(entry.actorId)?.name ?? 'Former team member',
      }))
    : [];

  return (
    <div>
      <PageHeader
        className="mb-3 sm:mb-4 md:mb-5"
        title="Messages"
        description={
          <span className="flex flex-wrap items-center gap-2">
            <span>Coordinate store operations in one place.</span>
            <span className="inline-flex items-center gap-1 text-xs font-medium text-foreground tabular-nums">
              <MessageSquare className="h-3.5 w-3.5 text-primary" /> {unread.total} unread
            </span>
            {can(roles, Permission.MessagingAudit) && (
              <Badge variant="outline" className="text-[11px]">
                <ShieldCheck className="mr-1 h-3 w-3" /> Audit enabled
              </Badge>
            )}
          </span>
        }
      />
      <MessagingWorkspace
        channels={channels}
        channelPreviews={channelPreviews}
        directConversations={directConversations}
        directTargets={directTargets}
        selectedDirect={selectedDirect}
        canStartDirect={can(roles, Permission.MessagingDirect)}
        canDirectReply={can(roles, Permission.MessagingRead)}
        selectedChannelId={selected.id}
        messages={messageViews}
        query={sp.q ?? ''}
        unread={unread}
        currentUserId={session.userId!}
        canWrite={can(roles, Permission.MessagingWrite)}
        canAnnounce={can(roles, Permission.MessagingAnnouncement)}
        canModerate={can(roles, Permission.MessagingModerate)}
        canAudit={can(roles, Permission.MessagingAudit)}
        canCustomize={can(roles, Permission.MessagingCustomize)}
        storeEmojis={storeEmojis}
        quickReplies={quickReplies}
        audit={audit}
        totalMembers={membershipsRepo.forStore(storeId).length}
      />
    </div>
  );
}
