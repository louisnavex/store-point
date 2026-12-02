'use client';

import * as React from 'react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import {
  Archive,
  ArrowDown,
  Bell,
  Check,
  CheckCheck,
  ChevronDown,
  ChevronRight,
  Edit3,
  Hash,
  History,
  Layers,
  Megaphone,
  Mic,
  MoreHorizontal,
  Paperclip,
  PartyPopper,
  Pin,
  PinOff,
  Plus,
  Reply,
  Search,
  Send,
  Settings2,
  ShieldCheck,
  Smile,
  SmilePlus,
  Sparkles,
  Trash2,
  Upload,
  UserPlus,
  X,
} from 'lucide-react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Badge } from '@/components/ui/badge';
import { Avatar } from '@/components/ui/avatar';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { cn } from '@/lib/utils';
import type {
  Channel,
  DirectConversation,
  DirectTarget,
  EmojiCategory,
  Message,
  MessageAudit,
  MessageRevision,
  StoreMessageEmoji,
  StoreQuickReply,
  UnreadSummary,
} from '@/lib/types';
import {
  acknowledgeAnnouncement,
  createChannel,
  createQuickReplyAction,
  createStoreEmojiAction,
  deleteAttachment,
  deleteChannel,
  deleteMessage,
  deleteQuickReplyAction,
  deleteStoreEmojiAction,
  editMessage,
  getMessageRevisions,
  markChannelRead,
  sendMessageWithAttachments,
  startDirectConversation,
  togglePin,
  toggleReaction,
  updateQuickReplyAction,
  updateStoreEmojiAction,
} from './actions';
import {
  MessageAttachments,
  PendingAttachmentList,
  RecordingIndicator,
  UploadProgress,
  createPendingAttachment,
  readImageDimensions,
  revokePendingAttachment,
  useVoiceRecorder,
  type AttachmentView,
  type PendingAttachment,
} from './message-attachments';
import { ATTACHMENT_TOTAL_LIMIT, MAX_ATTACHMENTS_PER_MESSAGE, validateAttachment } from '@/lib/messaging/media-kind';
import {
  ReactionRain,
  WorkspaceEmojiRain,
  getCelebrationEmoji,
  useReactionRain,
  useWorkspaceRain,
} from './reaction-rain';

export interface MessageView {
  message: Message;
  authorName: string;
  authorInitial: string;
  acknowledged: boolean;
  /** True once another participant has seen the message; edits are then locked. */
  seen: boolean;
  acknowledgmentCount?: number;
  attachments: AttachmentView[];
}

type AuditView = MessageAudit & { actorName: string };

/** Quick-reaction palettes with categories */
const EMOJI_PALETTES = {
  quick: ['👍', '❤️', '🎉', '🔥', '😂', '👀', '✅', '🙏', '🚀', '💯'] as const,
  celebrate: ['🥳', '🎊', '✨', '🍾', '🏆', '👏', '💖', '🎈', '⭐', '🍻'] as const,
  ops: ['📦', '💰', '🏷️', '⚡', '🛒', '⚠️', '📋', '🚚', '🫡', '🤝'] as const,
};

type PickerCategory = EmojiCategory | 'store';

function buildCategoryEmojis(
  category: PickerCategory,
  storeEmojis: StoreMessageEmoji[],
): Array<{ emoji: string; label?: string; custom?: boolean }> {
  if (category === 'store') {
    return storeEmojis.map((item) => ({ emoji: item.emoji, label: item.label || 'Store emoji', custom: true }));
  }
  const byGlyph = new Map<string, { emoji: string; label?: string; custom?: boolean }>();
  for (const glyph of EMOJI_PALETTES[category]) {
    byGlyph.set(glyph, { emoji: glyph });
  }
  for (const item of storeEmojis) {
    if (item.category === category) {
      byGlyph.set(item.emoji, { emoji: item.emoji, label: item.label || 'Store emoji', custom: true });
    }
  }
  return Array.from(byGlyph.values());
}

function countDescendants(rootId: string, childrenByParent: Map<string, MessageView[]>): number {
  const visited = new Set<string>([rootId]);
  const stack = [...(childrenByParent.get(rootId) ?? [])];
  let total = 0;
  while (stack.length > 0) {
    const current = stack.pop()!;
    if (visited.has(current.message.id)) continue;
    visited.add(current.message.id);
    total += 1;
    const kids = childrenByParent.get(current.message.id);
    if (kids) {
      for (const kid of kids) {
        if (!visited.has(kid.message.id)) stack.push(kid);
      }
    }
  }
  return total;
}

/** Day separator between message runs — Today / Yesterday / full date. */
function DateDivider({ iso }: { iso: string }) {
  const date = new Date(iso);
  const today = new Date();
  const yesterday = new Date(today);
  yesterday.setDate(today.getDate() - 1);
  let label = date.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' });
  if (date.toDateString() === today.toDateString()) label = 'Today';
  else if (date.toDateString() === yesterday.toDateString()) label = 'Yesterday';
  return (
    <div className="flex items-center gap-3 py-1" role="separator" aria-label={label}>
      <div className="h-px flex-1 bg-border" />
      <span className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">{label}</span>
      <div className="h-px flex-1 bg-border" />
    </div>
  );
}

function shortTime(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  const today = new Date();
  if (d.toDateString() === today.toDateString()) {
    return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  }
  return d.toLocaleDateString([], { month: 'short', day: 'numeric' });
}

type ConfirmRequest =
  | { kind: 'delete-message'; messageId: string; isReply?: boolean }
  | { kind: 'archive-channel'; channel: Channel }
  | { kind: 'delete-attachment'; attachmentId: string }
  | { kind: 'delete-store-emoji'; item: StoreMessageEmoji }
  | { kind: 'delete-quick-reply'; item: StoreQuickReply };

export function MessagingWorkspace({
  channels,
  channelPreviews = {},
  directConversations,
  directTargets,
  selectedDirect,
  canStartDirect,
  canDirectReply,
  selectedChannelId,
  messages,
  query,
  unread,
  currentUserId,
  canWrite,
  canAnnounce,
  canModerate,
  canAudit,
  canCustomize = false,
  storeEmojis = [],
  quickReplies = [],
  audit,
  totalMembers,
}: {
  channels: Channel[];
  channelPreviews?: Record<string, { lastBody: string; lastAt: string }>;
  directConversations: DirectConversation[];
  directTargets: DirectTarget[];
  selectedDirect: DirectConversation | null;
  canStartDirect: boolean;
  canDirectReply: boolean;
  selectedChannelId: string;
  messages: MessageView[];
  query: string;
  unread: UnreadSummary;
  currentUserId: string;
  canWrite: boolean;
  canAnnounce: boolean;
  canModerate: boolean;
  canAudit: boolean;
  canCustomize?: boolean;
  storeEmojis?: StoreMessageEmoji[];
  quickReplies?: StoreQuickReply[];
  audit: AuditView[];
  totalMembers: number;
}) {
  const router = useRouter();
  const selectedChannel = selectedDirect?.channel ?? channels.find((channel) => channel.id === selectedChannelId) ?? channels[0];
  const [search, setSearch] = useState(query);
  const [roomFilter, setRoomFilter] = useState('');
  const [mobileSearchOpen, setMobileSearchOpen] = useState(Boolean(query));
  const [replyTo, setReplyTo] = useState<MessageView | null>(null);
  const [editing, setEditing] = useState<MessageView | null>(null);
  const [messageFilter, setMessageFilter] = useState<'all' | 'pinned' | 'media'>('all');
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false);
  const [pinnedModalOpen, setPinnedModalOpen] = useState(false);
  const [customizeModal, setCustomizeModal] = useState<{ open: boolean; tab: 'emojis' | 'replies' }>({
    open: false,
    tab: 'emojis',
  });
  const [confirmRequest, setConfirmRequest] = useState<ConfirmRequest | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);
  const [showScrollBottom, setShowScrollBottom] = useState(false);
  const [dragActive, setDragActive] = useState(false);
  const dragDepthRef = useRef(0);
  const refreshTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const messageScrollRef = useRef<HTMLDivElement>(null);
  const composerFocusRef = useRef<(() => void) | null>(null);
  const composerAddFilesRef = useRef<((files: FileList | File[]) => void) | null>(null);
  const bottomRef = useRef<HTMLDivElement>(null);
  const prevChannelRef = useRef<string | null>(null);

  // Height measurement for workspace emoji shower
  const containerHeightRef = useRef<number>(650);
  const { drops: workspaceDrops, triggerRain: triggerWorkspaceRain } = useWorkspaceRain(containerHeightRef);

  const refreshSoon = useCallback(() => {
    if (refreshTimer.current) return;
    refreshTimer.current = setTimeout(() => {
      refreshTimer.current = null;
      router.refresh();
    }, 250);
  }, [router]);

  useEffect(() => {
    return () => {
      if (refreshTimer.current) clearTimeout(refreshTimer.current);
    };
  }, []);

  // Mark channel read on select
  useEffect(() => {
    void markChannelRead(selectedChannelId).then(() => router.refresh());
  }, [router, selectedChannelId]);

  // Live polling for near real-time updates and incoming emoji celebrations
  useEffect(() => {
    let interval: ReturnType<typeof setInterval> | null = null;
    const poll = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
        router.refresh();
      }
    };
    interval = setInterval(poll, 4000);
    window.addEventListener('focus', poll);
    return () => {
      if (interval) clearInterval(interval);
      window.removeEventListener('focus', poll);
    };
  }, [router]);

  // Detect incoming reactions on messages sent by the current user ("make emojis rain to the sent user")
  const prevMessagesRef = useRef<MessageView[]>(messages);
  useEffect(() => {
    const prevMap = new Map(prevMessagesRef.current.map((m) => [m.message.id, m.message.reactions]));
    for (const item of messages) {
      if (item.message.authorId === currentUserId) {
        const oldReactions = prevMap.get(item.message.id) ?? {};
        for (const [emoji, users] of Object.entries(item.message.reactions)) {
          const oldUsers = oldReactions[emoji] ?? [];
          const newReactors = users.filter((u) => u !== currentUserId && !oldUsers.includes(u));
          if (newReactors.length > 0) {
            triggerWorkspaceRain(emoji, 32);
            toast.success(`Reaction ${emoji} received on your message!`);
          }
        }
      }
    }
    prevMessagesRef.current = messages;
  }, [messages, currentUserId, triggerWorkspaceRain]);

  // Modern chat scroll behavior
  useEffect(() => {
    const el = messageScrollRef.current;
    if (el) containerHeightRef.current = el.clientHeight || 650;
    const channelChanged = prevChannelRef.current !== selectedChannelId;
    prevChannelRef.current = selectedChannelId;
    if (channelChanged) {
      setShowScrollBottom(false);
      if (el && el.scrollHeight > el.clientHeight + 4) el.scrollTop = el.scrollHeight;
      else bottomRef.current?.scrollIntoView({ block: 'nearest' });
      return;
    }
    if (el && el.scrollHeight - el.scrollTop - el.clientHeight < 160) {
      el.scrollTop = el.scrollHeight;
      setShowScrollBottom(false);
    }
  }, [selectedChannelId, messages.length]);

  function handleMessageListScroll() {
    const el = messageScrollRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    setShowScrollBottom(distanceFromBottom > 220);
  }

  function scrollToLatest() {
    const el = messageScrollRef.current;
    if (el) {
      el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
    } else {
      bottomRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
    }
    setShowScrollBottom(false);
  }

  function chooseChannel(channelId: string) {
    setMobileDrawerOpen(false);
    const params = new URLSearchParams();
    params.set('channel', channelId);
    if (search.trim()) params.set('q', search.trim());
    router.push(`/messages?${params.toString()}`);
  }

  function chooseDirect(channelId: string) {
    setMobileDrawerOpen(false);
    const params = new URLSearchParams();
    params.set('dm', channelId);
    if (search.trim()) params.set('q', search.trim());
    router.push(`/messages?${params.toString()}`);
  }

  function submitSearch(event: React.FormEvent) {
    event.preventDefault();
    if (selectedDirect) chooseDirect(selectedChannelId);
    else chooseChannel(selectedChannelId);
  }

  async function executeConfirm() {
    if (!confirmRequest) return;
    setConfirmBusy(true);
    try {
      if (confirmRequest.kind === 'delete-message') {
        const result = await deleteMessage(confirmRequest.messageId);
        if (!result.ok) {
          toast.error(result.error ?? 'Could not delete message.');
          return;
        }
        setConfirmRequest(null);
        toast.success(confirmRequest.isReply ? 'Reply deleted' : 'Message deleted');
        router.refresh();
        return;
      }
      if (confirmRequest.kind === 'delete-attachment') {
        const result = await deleteAttachment(confirmRequest.attachmentId);
        if (!result.ok) {
          toast.error(result.error ?? 'Could not remove attachment.');
          return;
        }
        setConfirmRequest(null);
        toast.success('Attachment removed');
        refreshSoon();
        return;
      }
      if (confirmRequest.kind === 'archive-channel') {
        const result = await deleteChannel(confirmRequest.channel.id);
        if (!result.ok) {
          toast.error(result.error ?? 'Could not archive channel.');
          return;
        }
        setConfirmRequest(null);
        toast.success(`#${confirmRequest.channel.name} archived`);
        const fallback = channels.find((c) => c.id !== confirmRequest.channel.id);
        if (fallback) chooseChannel(fallback.id);
        else router.refresh();
        return;
      }
      if (confirmRequest.kind === 'delete-store-emoji') {
        const result = await deleteStoreEmojiAction(confirmRequest.item.id);
        if (!result.ok) {
          toast.error(result.error ?? 'Could not delete store emoji.');
          return;
        }
        setConfirmRequest(null);
        toast.success(`Removed ${confirmRequest.item.emoji} from store emojis`);
        router.refresh();
        return;
      }
      if (confirmRequest.kind === 'delete-quick-reply') {
        const result = await deleteQuickReplyAction(confirmRequest.item.id);
        if (!result.ok) {
          toast.error(result.error ?? 'Could not delete quick response.');
          return;
        }
        setConfirmRequest(null);
        toast.success(`Removed quick response "${confirmRequest.item.title}"`);
        router.refresh();
      }
    } finally {
      setConfirmBusy(false);
    }
  }

  // Filter messages
  const visibleMessages = useMemo(() => {
    if (messageFilter === 'pinned') return messages.filter((m) => m.message.pinned);
    if (messageFilter === 'media') return messages.filter((m) => m.attachments.length > 0);
    return messages;
  }, [messages, messageFilter]);

  const messageById = useMemo(
    () => new Map(visibleMessages.map((item) => [item.message.id, item])),
    [visibleMessages],
  );

  const topLevel = useMemo(
    () =>
      visibleMessages.filter(
        ({ message }) => !message.parentId || !messageById.has(message.parentId),
      ),
    [visibleMessages, messageById],
  );

  const childrenByParent = useMemo(() => {
    const map = new Map<string, MessageView[]>();
    for (const item of visibleMessages) {
      const parentId = item.message.parentId;
      if (!parentId || !messageById.has(parentId)) continue;
      const list = map.get(parentId) ?? [];
      list.push(item);
      map.set(parentId, list);
    }
    return map;
  }, [visibleMessages, messageById]);

  const pinned = messages.filter(({ message }) => message.pinned);
  const mediaCount = messages.filter((m) => m.attachments.length > 0).length;
  const selectedUnread = unread.channels.find((item) => item.channelId === selectedChannelId)?.unread ?? 0;
  const canInteract = canWrite || (!!selectedDirect && canDirectReply);
  const isCustomChannel =
    !selectedDirect &&
    selectedChannel.slug !== 'general' &&
    selectedChannel.slug !== 'announcements' &&
    selectedChannel.kind !== 'direct';

  // Message run grouping: within 5 mins from same author
  const messageGroups = useMemo(() => {
    const groups: Array<{ date: string; items: MessageView[] }> = [];
    for (const item of topLevel) {
      const day = new Date(item.message.createdAt).toDateString();
      const prevGroup = groups[groups.length - 1];
      const prevItem = prevGroup?.items[prevGroup.items.length - 1];
      const continuesRun =
        prevGroup !== undefined &&
        prevItem !== undefined &&
        prevGroup.date === day &&
        prevItem.message.authorId === item.message.authorId &&
        !prevItem.message.pinned &&
        !item.message.pinned &&
        new Date(item.message.createdAt).getTime() - new Date(prevItem.message.createdAt).getTime() <= 5 * 60_000;
      if (continuesRun) prevGroup!.items.push(item);
      else groups.push({ date: day, items: [item] });
    }
    return groups;
  }, [topLevel]);

  const normalizedRoomFilter = roomFilter.trim().toLowerCase();
  const filteredChannels = useMemo(
    () =>
      normalizedRoomFilter
        ? channels.filter(
            (ch) =>
              ch.name.toLowerCase().includes(normalizedRoomFilter) ||
              (ch.description ?? '').toLowerCase().includes(normalizedRoomFilter),
          )
        : channels,
    [channels, normalizedRoomFilter],
  );
  const filteredDirects = useMemo(
    () =>
      normalizedRoomFilter
        ? directConversations.filter(
            (conv) =>
              conv.partnerName.toLowerCase().includes(normalizedRoomFilter) ||
              conv.partnerEmail.toLowerCase().includes(normalizedRoomFilter),
          )
        : directConversations,
    [directConversations, normalizedRoomFilter],
  );
  const showRoomFilter = channels.length + directConversations.length > 4;
  const canDragDropFiles = canInteract || (selectedChannel.kind === 'announcement' && canAnnounce);

  return (
    <div className="grid gap-4 lg:grid-cols-[18.5rem_minmax(0,1fr)]">
      {/* Desktop Channel Sidebar */}
      <Card className="hidden h-fit overflow-hidden lg:sticky lg:top-20 lg:flex lg:flex-col">
        <CardHeader className="flex flex-row items-center justify-between gap-2 border-b bg-muted/20 px-4 py-3.5">
          <div className="min-w-0">
            <CardTitle className="text-sm">Store channels</CardTitle>
            <CardDescription className="truncate text-xs">Team rooms &amp; announcements</CardDescription>
          </div>
          {canModerate && <NewChannelDialog onCreated={(channelId) => chooseChannel(channelId)} />}
        </CardHeader>
        <CardContent className="space-y-1 p-2.5">
          {showRoomFilter && (
            <div className="relative mb-2">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={roomFilter}
                onChange={(event) => setRoomFilter(event.target.value)}
                placeholder="Filter rooms or DMs…"
                className="h-8 pl-8 pr-7 text-xs"
                aria-label="Filter rooms or direct messages"
              />
              {roomFilter && (
                <button
                  type="button"
                  onClick={() => setRoomFilter('')}
                  aria-label="Clear room filter"
                  className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded p-0.5 text-muted-foreground hover:text-foreground"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          )}

          {filteredChannels.length === 0 ? (
            <p className="px-2.5 py-2 text-xs text-muted-foreground">No channels match &ldquo;{roomFilter}&rdquo;.</p>
          ) : (
            filteredChannels.map((channel) => {
              const count = unread.channels.find((item) => item.channelId === channel.id)?.unread ?? 0;
              const isSelected = channel.id === selectedChannelId && !selectedDirect;
              const preview = channelPreviews[channel.id];
              return (
                <button
                  type="button"
                  key={channel.id}
                  onClick={() => chooseChannel(channel.id)}
                  className={cn(
                    'group flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-sm transition-colors',
                    isSelected
                      ? 'bg-primary/10 font-semibold text-primary'
                      : 'text-muted-foreground hover:bg-muted hover:text-foreground',
                  )}
                >
                  {channel.kind === 'announcement' ? (
                    <Megaphone className="h-4 w-4 shrink-0" />
                  ) : (
                    <Hash className="h-4 w-4 shrink-0" />
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-1">
                      <span className="truncate">{channel.name}</span>
                      {preview?.lastAt && (
                        <span className="shrink-0 text-[10px] font-normal tabular-nums opacity-70">
                          {shortTime(preview.lastAt)}
                        </span>
                      )}
                    </div>
                    {preview?.lastBody && (
                      <p className="truncate text-[11px] font-normal text-muted-foreground/80">
                        {preview.lastBody}
                      </p>
                    )}
                  </div>
                  {count > 0 && (
                    <Badge variant={isSelected ? 'default' : 'secondary'} className="shrink-0 px-1.5 tabular-nums">
                      {count}
                    </Badge>
                  )}
                </button>
              );
            })
          )}

          {(canStartDirect || directConversations.length > 0) && (
            <div className="mt-4 border-t pt-3.5">
              <div className="mb-1.5 flex items-center justify-between px-2">
                <span className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                  Direct messages
                </span>
                {canStartDirect && <NewDirectDialog targets={directTargets} onStarted={(channelId) => chooseDirect(channelId)} />}
              </div>
              <div className="space-y-1">
                {directConversations.length === 0 ? (
                  <p className="px-2 py-1.5 text-[11px] text-muted-foreground">No direct chats yet.</p>
                ) : filteredDirects.length === 0 ? (
                  <p className="px-2 py-1.5 text-[11px] text-muted-foreground">No DMs match &ldquo;{roomFilter}&rdquo;.</p>
                ) : (
                  filteredDirects.map((conversation) => {
                    const isSelected = selectedDirect?.channel.id === conversation.channel.id;
                    return (
                      <button
                        type="button"
                        key={conversation.channel.id}
                        onClick={() => chooseDirect(conversation.channel.id)}
                        className={cn(
                          'group flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-sm transition-colors',
                          isSelected
                            ? 'bg-primary/10 font-semibold text-primary'
                            : 'text-muted-foreground hover:bg-muted hover:text-foreground',
                        )}
                      >
                        <Avatar name={conversation.partnerName} size="sm" />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between gap-1">
                            <span className="truncate">{conversation.partnerName}</span>
                            {conversation.lastMessageAt && (
                              <span className="shrink-0 text-[10px] font-normal tabular-nums opacity-70">
                                {shortTime(conversation.lastMessageAt)}
                              </span>
                            )}
                          </div>
                          {conversation.lastMessageBody && (
                            <p className="truncate text-[11px] font-normal text-muted-foreground/80">
                              {conversation.lastMessageBody}
                            </p>
                          )}
                        </div>
                        {conversation.unread > 0 && (
                          <Badge variant={isSelected ? 'default' : 'secondary'} className="shrink-0 px-1.5 tabular-nums">
                            {conversation.unread}
                          </Badge>
                        )}
                      </button>
                    );
                  })
                )}
              </div>
            </div>
          )}

          <div className="mt-4 rounded-lg border border-dashed bg-muted/20 p-3 text-xs leading-relaxed text-muted-foreground">
            <div className="mb-1 flex items-center gap-1.5 font-semibold text-foreground">
              <ShieldCheck className="h-3.5 w-3.5 text-primary" /> Audited workspace
            </div>
            Edits lock once seen. Reactions, pins, attachments, and acknowledgments are preserved.
          </div>
        </CardContent>
      </Card>

      <div className="flex min-w-0 flex-col gap-3">
        {/* Mobile Channel Navigation Bar & Drawer Trigger (44px touch targets) */}
        <div className="flex items-center gap-2 lg:hidden">
          <Button
            type="button"
            variant="outline"
            onClick={() => setMobileDrawerOpen(true)}
            className="h-11 shrink-0 gap-1.5 rounded-xl border-dashed px-3.5 text-xs font-semibold shadow-2xs"
            aria-label="Browse channels and conversations"
          >
            <Layers className="h-4 w-4 text-primary" />
            <span>Rooms</span>
            {unread.total > 0 && (
              <span className="flex h-5 min-w-5 items-center justify-center rounded-full bg-primary px-1.5 text-[10px] font-bold tabular-nums text-primary-foreground">
                {unread.total}
              </span>
            )}
          </Button>

          {/* Touch-ergonomic horizontal scroller */}
          <div className="scroll-thin flex flex-1 items-center gap-1.5 overflow-x-auto pb-0.5">
            {channels.map((channel) => {
              const count = unread.channels.find((item) => item.channelId === channel.id)?.unread ?? 0;
              const isSelected = channel.id === selectedChannelId && !selectedDirect;
              return (
                <button
                  key={channel.id}
                  type="button"
                  onClick={() => chooseChannel(channel.id)}
                  className={cn(
                    'inline-flex h-11 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl border px-3 text-xs font-medium transition-colors',
                    isSelected
                      ? 'border-primary bg-primary/10 font-semibold text-primary'
                      : 'border-border bg-card text-muted-foreground hover:text-foreground',
                  )}
                >
                  {channel.kind === 'announcement' ? (
                    <Megaphone className="h-3.5 w-3.5" />
                  ) : (
                    <Hash className="h-3.5 w-3.5" />
                  )}
                  <span>{channel.name}</span>
                  {count > 0 && (
                    <span className="flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 text-[10px] font-bold tabular-nums text-primary-foreground">
                      {count}
                    </span>
                  )}
                </button>
              );
            })}
            {directConversations.map((conversation) => {
              const isSelected = selectedDirect?.channel.id === conversation.channel.id;
              return (
                <button
                  key={conversation.channel.id}
                  type="button"
                  onClick={() => chooseDirect(conversation.channel.id)}
                  className={cn(
                    'inline-flex h-11 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl border px-3 text-xs font-medium transition-colors',
                    isSelected
                      ? 'border-primary bg-primary/10 font-semibold text-primary'
                      : 'border-border bg-card text-muted-foreground hover:text-foreground',
                  )}
                >
                  <Avatar name={conversation.partnerName} size="xs" />
                  <span>{conversation.partnerName.split(' ')[0]}</span>
                  {conversation.unread > 0 && (
                    <span className="flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 text-[10px] font-bold tabular-nums text-primary-foreground">
                      {conversation.unread}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </div>

        {/* Mobile Full Channel Sheet Drawer */}
        <Dialog open={mobileDrawerOpen} onOpenChange={setMobileDrawerOpen}>
          <DialogContent className="max-w-md rounded-t-2xl p-5 sm:rounded-2xl">
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2 text-base font-semibold">
                <Layers className="h-4 w-4 text-primary" /> Store channels &amp; DMs
              </DialogTitle>
              <DialogDescription className="text-xs">
                Switch rooms, start a channel, or message teammates privately.
              </DialogDescription>
            </DialogHeader>

            <div className="space-y-4 pt-1">
              {showRoomFilter && (
                <div className="relative">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                  <Input
                    value={roomFilter}
                    onChange={(event) => setRoomFilter(event.target.value)}
                    placeholder="Filter rooms or DMs…"
                    className="h-10 pl-9 pr-8 text-sm"
                    aria-label="Filter rooms or direct messages"
                  />
                  {roomFilter && (
                    <button
                      type="button"
                      onClick={() => setRoomFilter('')}
                      aria-label="Clear room filter"
                      className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-muted-foreground hover:text-foreground"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  )}
                </div>
              )}

              <div>
                <div className="mb-2 flex items-center justify-between">
                  <p className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">Channels</p>
                  {canModerate && (
                    <NewChannelDialog
                      onCreated={(channelId) => {
                        setMobileDrawerOpen(false);
                        chooseChannel(channelId);
                      }}
                    />
                  )}
                </div>
                <div className="space-y-1">
                  {filteredChannels.map((channel) => {
                    const count = unread.channels.find((item) => item.channelId === channel.id)?.unread ?? 0;
                    const isSelected = channel.id === selectedChannelId && !selectedDirect;
                    const preview = channelPreviews[channel.id];
                    return (
                      <button
                        key={channel.id}
                        type="button"
                        onClick={() => chooseChannel(channel.id)}
                        className={cn(
                          'flex min-h-[48px] w-full items-center justify-between gap-2 rounded-xl p-2.5 text-left transition-colors',
                          isSelected ? 'bg-primary/10 font-semibold text-primary' : 'hover:bg-muted',
                        )}
                      >
                        <div className="flex min-w-0 items-center gap-3">
                          <div
                            className={cn(
                              'flex h-9 w-9 shrink-0 items-center justify-center rounded-lg',
                              isSelected ? 'bg-primary text-primary-foreground' : 'bg-muted',
                            )}
                          >
                            {channel.kind === 'announcement' ? (
                              <Megaphone className="h-4 w-4" />
                            ) : (
                              <Hash className="h-4 w-4" />
                            )}
                          </div>
                          <div className="min-w-0">
                            <p className="truncate text-sm font-medium">{channel.name}</p>
                            <p className="truncate text-[11px] font-normal text-muted-foreground">
                              {preview?.lastBody || channel.description}
                            </p>
                          </div>
                        </div>
                        {count > 0 && <Badge variant="default" className="tabular-nums">{count}</Badge>}
                      </button>
                    );
                  })}
                </div>
              </div>

              {(canStartDirect || directConversations.length > 0) && (
                <div className="border-t pt-3">
                  <div className="mb-2 flex items-center justify-between">
                    <p className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
                      Direct messages
                    </p>
                    {canStartDirect && (
                      <NewDirectDialog
                        targets={directTargets}
                        onStarted={(channelId) => {
                          setMobileDrawerOpen(false);
                          chooseDirect(channelId);
                        }}
                      />
                    )}
                  </div>
                  {directConversations.length === 0 ? (
                    <p className="py-2 text-xs text-muted-foreground">No direct conversations yet.</p>
                  ) : (
                    <div className="space-y-1">
                      {filteredDirects.map((conv) => {
                        const isSelected = selectedDirect?.channel.id === conv.channel.id;
                        return (
                          <button
                            key={conv.channel.id}
                            type="button"
                            onClick={() => chooseDirect(conv.channel.id)}
                            className={cn(
                              'flex min-h-[48px] w-full items-center justify-between gap-2 rounded-xl p-2.5 text-left transition-colors',
                              isSelected ? 'bg-primary/10 font-semibold text-primary' : 'hover:bg-muted',
                            )}
                          >
                            <div className="flex min-w-0 items-center gap-2.5">
                              <Avatar name={conv.partnerName} size="sm" />
                              <div className="min-w-0">
                                <p className="truncate text-sm font-medium">{conv.partnerName}</p>
                                <p className="truncate text-[11px] font-normal text-muted-foreground">
                                  {conv.lastMessageBody || conv.partnerEmail}
                                </p>
                              </div>
                            </div>
                            {conv.unread > 0 && <Badge variant="default" className="tabular-nums">{conv.unread}</Badge>}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}
            </div>
          </DialogContent>
        </Dialog>

        {/* Responsive Contained Chat Window with Drag & Drop Attachment Zone */}
        <Card
          onDragEnter={(event) => {
            if (!canDragDropFiles) return;
            if (!event.dataTransfer?.types?.includes('Files')) return;
            event.preventDefault();
            dragDepthRef.current += 1;
            setDragActive(true);
          }}
          onDragOver={(event) => {
            if (!canDragDropFiles) return;
            if (!event.dataTransfer?.types?.includes('Files')) return;
            event.preventDefault();
          }}
          onDragLeave={(event) => {
            if (!canDragDropFiles) return;
            if (!event.dataTransfer?.types?.includes('Files')) return;
            event.preventDefault();
            dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
            if (dragDepthRef.current === 0) setDragActive(false);
          }}
          onDrop={(event) => {
            if (!canDragDropFiles) return;
            event.preventDefault();
            dragDepthRef.current = 0;
            setDragActive(false);
            if (event.dataTransfer?.files?.length) {
              composerAddFilesRef.current?.(event.dataTransfer.files);
              composerFocusRef.current?.();
            }
          }}
          className="relative flex h-[calc(100dvh-11.5rem)] min-h-[28rem] flex-col overflow-hidden shadow-sm sm:h-[calc(100dvh-10.5rem)] lg:h-[calc(100dvh-9.5rem)]"
        >
          {/* Drag-and-drop Overlay */}
          {dragActive && (
            <div className="pointer-events-none absolute inset-0 z-40 flex flex-col items-center justify-center gap-2 border-2 border-dashed border-primary bg-background/90 backdrop-blur-xs">
              <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-primary/10 text-primary">
                <Upload className="h-6 w-6" />
              </div>
              <p className="text-sm font-semibold">Drop files to attach</p>
              <p className="text-xs text-muted-foreground">Images, audio, documents, or video up to 48 MB</p>
            </div>
          )}

          {/* Workspace-Wide Falling Emoji Rain Shower */}
          <WorkspaceEmojiRain drops={workspaceDrops} />

          {/* Chat Header */}
          <div className="shrink-0 border-b bg-gradient-to-r from-primary/[0.07] to-transparent px-3 py-2.5 sm:px-5 sm:py-3.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-2.5 sm:gap-3">
                {selectedDirect ? (
                  <Avatar name={selectedDirect.partnerName} size="md" className="shrink-0 rounded-xl shadow-2xs" />
                ) : (
                  <div
                    className={cn(
                      'flex h-9 w-9 shrink-0 items-center justify-center rounded-xl shadow-2xs',
                      selectedChannel.kind === 'announcement'
                        ? 'bg-amber-100 text-amber-700 dark:bg-amber-950/50 dark:text-amber-300'
                        : 'bg-primary/10 text-primary',
                    )}
                  >
                    {selectedChannel.kind === 'announcement' ? (
                      <Megaphone className="h-4 w-4" />
                    ) : (
                      <Hash className="h-4 w-4" />
                    )}
                  </div>
                )}
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <h2 className="truncate text-sm font-bold sm:text-base">
                      {selectedDirect ? selectedDirect.partnerName : selectedChannel.name}
                    </h2>
                    {selectedDirect && (
                      <Badge variant="outline" className="py-0 text-[10px]">
                        Private
                      </Badge>
                    )}
                    {selectedUnread > 0 && (
                      <Badge variant="default" className="py-0 text-[10px] tabular-nums">
                        {selectedUnread} new
                      </Badge>
                    )}
                  </div>
                  <p className="truncate text-[11px] text-muted-foreground sm:text-xs">
                    {selectedDirect ? selectedDirect.partnerEmail : selectedChannel.description}
                  </p>
                </div>
              </div>

              {/* Header Controls */}
              <div className="flex shrink-0 items-center gap-1.5">
                {canCustomize && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => setCustomizeModal({ open: true, tab: 'emojis' })}
                    className="h-10 gap-1.5 rounded-lg px-2.5 text-xs font-medium text-muted-foreground hover:bg-muted hover:text-foreground sm:h-9"
                    title="Manage store emojis & quick responses"
                    aria-label="Manage store emojis and quick responses"
                  >
                    <Settings2 className="h-4 w-4" />
                    <span className="hidden md:inline">Store kit</span>
                  </Button>
                )}

                {/* Rain Celebration Action Button */}
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    triggerWorkspaceRain('🎉', 35);
                    toast.success('Emoji celebration shower! 🎉');
                  }}
                  className="h-10 gap-1.5 rounded-lg px-2.5 text-xs font-medium text-primary hover:bg-primary/10 sm:h-9"
                  title="Make celebration emojis rain"
                >
                  <PartyPopper className="h-4 w-4" />
                  <span className="hidden md:inline">Celebrate</span>
                </Button>

                {/* Mobile Search Toggle */}
                <Button
                  type="button"
                  variant={mobileSearchOpen ? 'secondary' : 'ghost'}
                  size="icon"
                  onClick={() => setMobileSearchOpen((v) => !v)}
                  className="h-10 w-10 sm:hidden"
                  aria-label="Toggle message search"
                >
                  <Search className="h-4 w-4" />
                </Button>

                {/* Desktop Search Form */}
                <form onSubmit={submitSearch} className="hidden items-center gap-1.5 sm:flex">
                  <div className="relative w-44 md:w-52">
                    <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
                    <Input
                      value={search}
                      onChange={(event) => setSearch(event.target.value)}
                      placeholder="Search messages…"
                      className="h-9 pl-7 text-xs"
                      aria-label="Search messages"
                    />
                  </div>
                  {query && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="h-9 px-2"
                      onClick={() => {
                        setSearch('');
                        router.push(
                          selectedDirect ? `/messages?dm=${selectedChannelId}` : `/messages?channel=${selectedChannelId}`,
                        );
                      }}
                      aria-label="Clear search"
                    >
                      <X className="h-3.5 w-3.5" />
                    </Button>
                  )}
                </form>

                {/* Channel archive option for custom channels */}
                {canModerate && isCustomChannel && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="h-10 w-10 text-muted-foreground hover:text-destructive sm:h-9 sm:w-9"
                    onClick={() => setConfirmRequest({ kind: 'archive-channel', channel: selectedChannel })}
                    aria-label={`Archive #${selectedChannel.name}`}
                    title={`Archive #${selectedChannel.name}`}
                  >
                    <Trash2 className="h-4 w-4" />
                  </Button>
                )}
              </div>
            </div>

            {/* Filter strip & optional expandable mobile search */}
            <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center rounded-lg border bg-muted/40 p-0.5 text-xs">
                <button
                  type="button"
                  onClick={() => setMessageFilter('all')}
                  className={cn(
                    'rounded-md px-2.5 py-1 text-xs font-medium transition',
                    messageFilter === 'all'
                      ? 'bg-background text-foreground shadow-2xs'
                      : 'text-muted-foreground hover:text-foreground',
                  )}
                >
                  All
                </button>
                {pinned.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setMessageFilter('pinned')}
                    className={cn(
                      'flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-medium transition',
                      messageFilter === 'pinned'
                        ? 'bg-background text-foreground shadow-2xs'
                        : 'text-muted-foreground hover:text-foreground',
                    )}
                  >
                    <Pin className="h-3 w-3 text-amber-600" />
                    <span className="tabular-nums">Pinned ({pinned.length})</span>
                  </button>
                )}
                {mediaCount > 0 && (
                  <button
                    type="button"
                    onClick={() => setMessageFilter('media')}
                    className={cn(
                      'rounded-md px-2.5 py-1 text-xs font-medium tabular-nums transition',
                      messageFilter === 'media'
                        ? 'bg-background text-foreground shadow-2xs'
                        : 'text-muted-foreground hover:text-foreground',
                    )}
                  >
                    Media ({mediaCount})
                  </button>
                )}
              </div>

              {query && (
                <span className="text-[11px] text-muted-foreground">
                  Filtered by &ldquo;{query}&rdquo;
                </span>
              )}
            </div>

            {mobileSearchOpen && (
              <form onSubmit={submitSearch} className="mt-2 flex gap-1.5 sm:hidden">
                <div className="relative flex-1">
                  <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
                  <Input
                    value={search}
                    onChange={(event) => setSearch(event.target.value)}
                    placeholder="Search messages or filenames…"
                    className="h-10 pl-8 text-xs"
                    aria-label="Search messages"
                  />
                </div>
                <Button type="submit" size="sm" variant="secondary" className="h-10 px-3 text-xs">
                  Go
                </Button>
                {query && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="h-10 w-10 shrink-0"
                    onClick={() => {
                      setSearch('');
                      setMobileSearchOpen(false);
                      router.push(
                        selectedDirect ? `/messages?dm=${selectedChannelId}` : `/messages?channel=${selectedChannelId}`,
                      );
                    }}
                    aria-label="Clear search"
                  >
                    <X className="h-4 w-4" />
                  </Button>
                )}
              </form>
            )}
          </div>

          {/* Pinned announcement / message alert banner */}
          {pinned.length > 0 && messageFilter !== 'pinned' && (
            <div className="flex shrink-0 items-center justify-between gap-2 border-b bg-amber-50/80 px-3.5 py-2 text-xs dark:bg-amber-950/25">
              <div className="flex min-w-0 items-center gap-2">
                <Pin className="h-3.5 w-3.5 shrink-0 text-amber-700 dark:text-amber-400" />
                <span className="font-semibold text-amber-900 dark:text-amber-200">Pinned:</span>
                <span className="truncate text-amber-900/90 dark:text-amber-200/90">
                  {pinned[0]?.message.body || 'Pinned attachment'}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setPinnedModalOpen(true)}
                className="shrink-0 rounded-md px-2 py-1 text-[11px] font-semibold text-amber-800 underline hover:bg-amber-100/70 dark:text-amber-300 dark:hover:bg-amber-900/40"
              >
                View ({pinned.length})
              </button>
            </div>
          )}

          {/* Message List + Scroll-to-latest Button */}
          <div className="relative flex min-h-0 flex-1 flex-col">
            <div
              ref={messageScrollRef}
              onScroll={handleMessageListScroll}
              className="scroll-thin flex-1 space-y-4 overflow-y-auto bg-background/50 p-3 sm:p-5"
            >
              {visibleMessages.length === 0 ? (
                <div className="flex min-h-[14rem] flex-col items-center justify-center text-center">
                  <div className="rounded-2xl bg-primary/10 p-3 text-primary">
                    <Archive className="h-6 w-6" />
                  </div>
                  <h3 className="mt-3 text-sm font-semibold sm:text-base">
                    {query
                      ? 'No messages found'
                      : messageFilter === 'pinned'
                        ? 'No pinned messages'
                        : messageFilter === 'media'
                          ? 'No media files in this channel'
                          : `Welcome to ${selectedChannel.name}`}
                  </h3>
                  <p className="mt-1 max-w-sm text-xs text-muted-foreground sm:text-sm">
                    {query
                      ? 'Try a different search term.'
                      : messageFilter === 'pinned'
                        ? 'Pin key notices and updates to keep them at the top.'
                        : messageFilter === 'media'
                          ? 'Photos, voice notes, and documents shared in this channel will show here.'
                          : selectedChannel.kind === 'announcement'
                            ? 'Leadership updates will appear here.'
                            : 'Start the conversation with your store team.'}
                  </p>
                </div>
              ) : (
                messageGroups.map((group, groupIndex) => {
                  const first = group.items[0]!;
                  const showDivider = groupIndex === 0 || messageGroups[groupIndex - 1]!.date !== group.date;
                  return (
                    <React.Fragment key={first.message.id}>
                      {showDivider && <DateDivider iso={first.message.createdAt} />}
                      <div className="space-y-2">
                        {group.items.map((item, itemIndex) => (
                          <MessageItem
                            key={item.message.id}
                            item={item}
                            grouped={itemIndex > 0}
                            childrenByParent={childrenByParent}
                            messageById={messageById}
                            currentUserId={currentUserId}
                            canWrite={canInteract}
                            canModerate={canModerate}
                            canAudit={canAudit}
                            canCustomize={canCustomize}
                            storeEmojis={storeEmojis}
                            onOpenCustomize={(tab) => setCustomizeModal({ open: true, tab })}
                            onReply={(target) => {
                              setReplyTo(target);
                              composerFocusRef.current?.();
                            }}
                            onEdit={() => setEditing(item)}
                            onDelete={() =>
                              setConfirmRequest({ kind: 'delete-message', messageId: item.message.id })
                            }
                            onRequestDeleteReply={(replyId) =>
                              setConfirmRequest({ kind: 'delete-message', messageId: replyId, isReply: true })
                            }
                            onRequestDeleteAttachment={(attachmentId) =>
                              setConfirmRequest({ kind: 'delete-attachment', attachmentId })
                            }
                            onRefresh={refreshSoon}
                            totalMembers={totalMembers}
                            editing={editing?.message.id === item.message.id ? editing : null}
                            clearEditing={() => setEditing(null)}
                            onWorkspaceRain={(emoji) => triggerWorkspaceRain(emoji, 30)}
                          />
                        ))}
                      </div>
                    </React.Fragment>
                  );
                })
              )}
              <div ref={bottomRef} aria-hidden="true" />
            </div>

            {showScrollBottom && (
              <button
                type="button"
                onClick={scrollToLatest}
                aria-label="Scroll to latest messages"
                className="absolute bottom-3 right-3 z-20 inline-flex h-10 items-center gap-1.5 rounded-full border bg-card/95 px-3.5 text-xs font-semibold shadow-lg backdrop-blur-sm transition-transform hover:scale-105 active:scale-95 sm:bottom-4 sm:right-5"
              >
                <ArrowDown className="h-3.5 w-3.5 text-primary" />
                <span>Latest</span>
                {selectedUnread > 0 && (
                  <span className="flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 text-[10px] font-bold tabular-nums text-primary-foreground">
                    {selectedUnread}
                  </span>
                )}
              </button>
            )}
          </div>

          {/* Message Composer */}
          {canInteract || (selectedChannel.kind === 'announcement' && canAnnounce) ? (
            <Composer
              channel={selectedChannel}
              replyTo={replyTo}
              canWrite={canInteract}
              canAnnounce={canAnnounce}
              canCustomize={canCustomize}
              storeEmojis={storeEmojis}
              quickReplies={quickReplies}
              onOpenCustomize={(tab) => setCustomizeModal({ open: true, tab })}
              onCancelReply={() => setReplyTo(null)}
              registerFocus={(fn) => {
                composerFocusRef.current = fn;
              }}
              registerAddFiles={(fn) => {
                composerAddFilesRef.current = fn;
              }}
              onSent={(bodyText) => {
                setReplyTo(null);
                const customGlyphs = storeEmojis.map((entry) => entry.emoji);
                const emoji = getCelebrationEmoji(bodyText, customGlyphs);
                if (emoji) triggerWorkspaceRain(emoji, 32);
                router.refresh();
              }}
            />
          ) : (
            <div className="border-t bg-muted/20 px-4 py-3 text-xs text-muted-foreground">
              You have read-only access to this store’s messages.
            </div>
          )}
        </Card>

        {selectedChannel.kind === 'announcement' &&
          messages.some(
            ({ message }) => message.requiresAck && !messages.find((m) => m.message.id === message.id)?.acknowledged,
          ) && (
            <Card className="border-amber-300/70 bg-amber-50/60 dark:bg-amber-950/20">
              <CardContent className="flex items-center justify-between gap-3 p-3.5 text-xs">
                <div className="flex items-start gap-2">
                  <Bell className="mt-0.5 h-4 w-4 shrink-0 text-amber-700 dark:text-amber-400" />
                  <span>
                    Announcements are automatically recorded as seen when they become visible, so important updates
                    cannot be dismissed without an audit timestamp.
                  </span>
                </div>
              </CardContent>
            </Card>
          )}

        {audit.length > 0 && <AuditPreview audit={audit} />}
      </div>

      {/* Pinned Messages Modal */}
      <Dialog open={pinnedModalOpen} onOpenChange={setPinnedModalOpen}>
        <DialogContent className="rounded-t-2xl sm:max-w-lg sm:rounded-2xl">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-base font-semibold">
              <Pin className="h-4 w-4 text-amber-600" /> Pinned messages ({pinned.length})
            </DialogTitle>
            <DialogDescription className="text-xs">
              Key notices and operational updates pinned in {selectedDirect ? selectedDirect.partnerName : `#${selectedChannel.name}`}.
            </DialogDescription>
          </DialogHeader>
          <div className="max-h-[55dvh] space-y-2.5 overflow-y-auto pr-1 scroll-thin">
            {pinned.map((item) => (
              <div key={item.message.id} className="rounded-xl border bg-muted/20 p-3 text-sm">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Avatar name={item.authorName} size="xs" />
                    <span className="text-xs font-semibold">{item.authorName}</span>
                    <span className="text-[11px] tabular-nums text-muted-foreground">
                      {shortTime(item.message.createdAt)}
                    </span>
                  </div>
                  {canModerate && (
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      className="h-7 px-2 text-xs text-muted-foreground hover:text-foreground"
                      onClick={() =>
                        void togglePin(item.message.id).then((result) => {
                          if (!result.ok) toast.error(result.error);
                          else refreshSoon();
                        })
                      }
                    >
                      <PinOff className="mr-1 h-3 w-3" /> Unpin
                    </Button>
                  )}
                </div>
                {item.message.body ? (
                  <p className="mt-1.5 whitespace-pre-wrap break-words text-xs leading-relaxed text-foreground/90">
                    {item.message.body}
                  </p>
                ) : (
                  <p className="mt-1.5 text-xs italic text-muted-foreground">Pinned attachment</p>
                )}
              </div>
            ))}
          </div>
          <DialogFooter className="gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                setMessageFilter('pinned');
                setPinnedModalOpen(false);
              }}
            >
              Filter stream to pinned
            </Button>
            <Button type="button" onClick={() => setPinnedModalOpen(false)}>
              Done
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Store Emoji & Quick Response Manager */}
      {canCustomize && (
        <StoreMessagingCustomizeDialog
          open={
            customizeModal.open &&
            confirmRequest?.kind !== 'delete-store-emoji' &&
            confirmRequest?.kind !== 'delete-quick-reply'
          }
          tab={customizeModal.tab}
          onTabChange={(tab) => setCustomizeModal((prev) => ({ ...prev, tab }))}
          onOpenChange={(open) => setCustomizeModal((prev) => ({ ...prev, open }))}
          storeEmojis={storeEmojis}
          quickReplies={quickReplies}
          onChanged={() => router.refresh()}
          onRequestDeleteEmoji={(item) => setConfirmRequest({ kind: 'delete-store-emoji', item })}
          onRequestDeleteQuickReply={(item) => setConfirmRequest({ kind: 'delete-quick-reply', item })}
        />
      )}

      {/* Centralized Confirmation Modal */}
      <ConfirmDialog
        open={Boolean(confirmRequest)}
        onOpenChange={(open) => {
          if (!open) setConfirmRequest(null);
        }}
        title={
          confirmRequest?.kind === 'archive-channel'
            ? `Archive #${confirmRequest.channel.name}?`
            : confirmRequest?.kind === 'delete-attachment'
              ? 'Remove this attachment?'
              : confirmRequest?.kind === 'delete-store-emoji'
                ? `Remove ${confirmRequest.item.emoji} from store emojis?`
                : confirmRequest?.kind === 'delete-quick-reply'
                  ? `Delete quick response "${confirmRequest.item.title}"?`
                  : confirmRequest?.isReply
                    ? 'Delete this reply?'
                    : 'Delete this message?'
        }
        description={
          confirmRequest?.kind === 'archive-channel'
            ? 'This channel will be archived. Existing messages remain preserved in the audit log.'
            : confirmRequest?.kind === 'delete-attachment'
              ? 'The attachment file will be removed, while the message and its audit trail stay intact.'
              : confirmRequest?.kind === 'delete-store-emoji'
                ? 'This custom emoji will no longer appear in the store emoji picker, though past reactions stay intact.'
                : confirmRequest?.kind === 'delete-quick-reply'
                  ? 'Team members will no longer see this template in Quick Responses.'
                  : 'It will be removed from the conversation and retained in the audit trail.'
        }
        confirmLabel={
          confirmRequest?.kind === 'archive-channel'
            ? 'Archive channel'
            : confirmRequest?.kind === 'delete-attachment'
              ? 'Remove attachment'
              : confirmRequest?.kind === 'delete-store-emoji'
                ? 'Remove emoji'
                : 'Delete'
        }
        variant="destructive"
        busy={confirmBusy}
        onConfirm={executeConfirm}
      />
    </div>
  );
}

function Composer({
  channel,
  replyTo,
  canWrite,
  canAnnounce,
  canCustomize,
  storeEmojis,
  quickReplies,
  onOpenCustomize,
  onCancelReply,
  registerFocus,
  registerAddFiles,
  onSent,
}: {
  channel: Channel;
  replyTo: MessageView | null;
  canWrite: boolean;
  canAnnounce: boolean;
  canCustomize: boolean;
  storeEmojis: StoreMessageEmoji[];
  quickReplies: StoreQuickReply[];
  onOpenCustomize: (tab: 'emojis' | 'replies') => void;
  onCancelReply: () => void;
  registerFocus?: (fn: () => void) => void;
  registerAddFiles?: (fn: (files: FileList | File[]) => void) => void;
  onSent: (body: string) => void;
}) {
  const [body, setBody] = useState('');
  const [items, setItems] = useState<PendingAttachment[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [showOpsReplies, setShowOpsReplies] = useState(false);
  const [showEmojiInsert, setShowEmojiInsert] = useState(false);
  const [emojiCategory, setEmojiCategory] = useState<PickerCategory>('quick');
  const fileInputRef = useRef<HTMLInputElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const recorder = useVoiceRecorder();
  const canPost = channel.kind === 'general' || channel.kind === 'direct' ? canWrite : replyTo ? canWrite : canAnnounce;
  const activeEmojis = buildCategoryEmojis(emojiCategory, storeEmojis);

  useEffect(() => {
    registerFocus?.(() => textareaRef.current?.focus());
  }, [registerFocus]);

  const itemsRef = useRef<PendingAttachment[]>([]);
  itemsRef.current = items;
  useEffect(() => () => {
    itemsRef.current.forEach(revokePendingAttachment);
  }, []);

  // Auto-resize composer textarea cleanly as lines are added via Enter
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 160)}px`;
  }, [body]);

  const totalBytes = items.reduce((sum, item) => sum + item.file.size, 0);
  const canSend = canPost && !submitting && !recorder.recording && (body.trim().length > 0 || items.length > 0);

  function insertEmoji(emoji: string) {
    setBody((prev) => `${prev}${prev && !prev.endsWith(' ') && !prev.endsWith('\n') ? ' ' : ''}${emoji} `);
    setShowEmojiInsert(false);
    textareaRef.current?.focus();
  }

  const addFiles = useCallback(
    (fileList: FileList | File[]) => {
      const accepted: PendingAttachment[] = [];
      let runningTotal = items.reduce((sum, item) => sum + item.file.size, 0);
      for (const file of Array.from(fileList)) {
        if (items.length + accepted.length >= MAX_ATTACHMENTS_PER_MESSAGE) {
          toast.error(`You can attach up to ${MAX_ATTACHMENTS_PER_MESSAGE} files per message.`);
          break;
        }
        const validation = validateAttachment({ mimeType: file.type, fileName: file.name, byteSize: file.size });
        if (!validation.ok) {
          toast.error(validation.error);
          continue;
        }
        if (runningTotal + file.size > ATTACHMENT_TOTAL_LIMIT) {
          toast.error('Attachments exceed the per-message size limit.');
          break;
        }
        runningTotal += file.size;
        accepted.push(createPendingAttachment(file, null));
      }
      if (accepted.length) {
        setItems((prev) => [...prev, ...accepted]);
        void hydrateImageDimensions(accepted);
      }
    },
    [items],
  );

  useEffect(() => {
    registerAddFiles?.(addFiles);
  }, [registerAddFiles, addFiles]);

  async function hydrateImageDimensions(candidates: PendingAttachment[]) {
    await Promise.all(
      candidates
        .filter((item) => item.kind === 'image')
        .map(async (item) => {
          const size = await readImageDimensions(item.file);
          if (!size) return;
          setItems((prev) =>
            prev.map((existing) =>
              existing.key === item.key ? { ...existing, width: size.width, height: size.height } : existing,
            ),
          );
        }),
    );
  }

  function removeItem(key: string) {
    setItems((prev) => {
      const target = prev.find((item) => item.key === key);
      if (target) revokePendingAttachment(target);
      return prev.filter((item) => item.key !== key);
    });
  }

  async function finishRecording() {
    const item = await recorder.stop();
    if (!item) return;
    if (items.length >= MAX_ATTACHMENTS_PER_MESSAGE) {
      revokePendingAttachment(item);
      toast.error(`You can attach up to ${MAX_ATTACHMENTS_PER_MESSAGE} files per message.`);
      return;
    }
    setItems((prev) => [...prev, item]);
  }

  async function submit(event?: React.FormEvent) {
    if (event) event.preventDefault();
    if (!canSend) return;
    setSubmitting(true);
    const sentText = body;
    const formData = new FormData();
    formData.set('channelId', channel.id);
    formData.set('body', body);
    if (replyTo) formData.set('parentId', replyTo.message.id);
    for (const item of items) {
      formData.append('files', item.file, item.file.name);
      formData.append('durationMs', item.durationMs ? String(Math.round(item.durationMs)) : '');
      formData.append('width', item.width ? String(Math.round(item.width)) : '');
      formData.append('height', item.height ? String(Math.round(item.height)) : '');
    }
    const result = await sendMessageWithAttachments(formData);
    setSubmitting(false);
    if (!result.ok) return toast.error(result.error);
    items.forEach(revokePendingAttachment);
    setItems([]);
    setBody('');
    setShowOpsReplies(false);
    setShowEmojiInsert(false);
    onSent(sentText);
  }

  function onKeyDown(e: React.KeyboardEvent<HTMLTextAreaElement>) {
    // Allow plain Enter (and Shift+Enter) to insert a newline naturally.
    // Ctrl+Enter / Cmd+Enter submits the message cleanly.
    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter' && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void submit();
    }
  }

  return (
    <form
      onSubmit={submit}
      className="shrink-0 border-t bg-card/95 p-2.5 pb-[max(0.75rem,env(safe-area-inset-bottom))] backdrop-blur-md sm:p-3.5"
    >
      {replyTo && (
        <div className="mb-2 flex items-center justify-between gap-2 rounded-xl border border-primary/20 bg-primary/5 px-3 py-1.5 text-xs text-muted-foreground">
          <span className="flex min-w-0 items-center gap-1.5">
            <Reply className="h-3.5 w-3.5 shrink-0 text-primary" />
            <span>Replying to</span>
            <Avatar name={replyTo.authorName} size="xs" />
            <strong className="truncate text-foreground">{replyTo.authorName}</strong>
            {replyTo.message.body && (
              <span className="hidden truncate opacity-75 sm:inline">· {replyTo.message.body}</span>
            )}
          </span>
          <button
            type="button"
            onClick={onCancelReply}
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg hover:bg-muted"
            aria-label="Cancel reply"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Quick Ops Replies Scroller */}
      {showOpsReplies && (
        <div className="scroll-thin mb-2 flex items-center gap-1.5 overflow-x-auto pb-1">
          {quickReplies.length === 0 ? (
            <span className="px-1 text-xs text-muted-foreground">No quick responses saved for this store yet.</span>
          ) : (
            quickReplies.map((reply) => (
              <button
                key={reply.id}
                type="button"
                title={reply.body}
                onClick={() => {
                  setBody((prev) =>
                    prev ? `${prev}${prev.endsWith('\n') || prev.endsWith(' ') ? '' : ' '}${reply.body}` : reply.body,
                  );
                  setShowOpsReplies(false);
                  textareaRef.current?.focus();
                }}
                className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full border bg-muted/40 px-3 text-xs font-medium text-foreground transition-colors hover:bg-primary/10 hover:text-primary active:scale-95"
              >
                <span>{reply.title}</span>
              </button>
            ))
          )}
          {canCustomize && (
            <button
              type="button"
              onClick={() => {
                setShowOpsReplies(false);
                onOpenCustomize('replies');
              }}
              className="inline-flex h-9 shrink-0 items-center gap-1 rounded-full border border-dashed px-3 text-xs font-medium text-primary transition-colors hover:bg-primary/10"
            >
              <Settings2 className="h-3.5 w-3.5" />
              <span>Manage</span>
            </button>
          )}
        </div>
      )}

      {/* Composer Inline Emoji Picker */}
      {showEmojiInsert && (
        <div className="mb-2 rounded-xl border bg-background p-2.5 shadow-sm">
          <div className="mb-2 flex items-center justify-between gap-2 border-b pb-1.5">
            <div className="scroll-thin flex items-center gap-1 overflow-x-auto text-xs font-medium">
              {(['quick', 'celebrate', 'ops', 'store'] as const).map((cat) => (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setEmojiCategory(cat)}
                  className={cn(
                    'shrink-0 rounded-md px-2.5 py-1 capitalize transition',
                    emojiCategory === cat ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:bg-muted',
                  )}
                >
                  {cat === 'store' ? `Store (${storeEmojis.length})` : cat}
                </button>
              ))}
            </div>
            <div className="flex shrink-0 items-center gap-1">
              {canCustomize && (
                <button
                  type="button"
                  onClick={() => {
                    setShowEmojiInsert(false);
                    onOpenCustomize('emojis');
                  }}
                  className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium text-primary hover:bg-primary/10"
                >
                  <Settings2 className="h-3 w-3" /> Manage
                </button>
              )}
              <button
                type="button"
                onClick={() => setShowEmojiInsert(false)}
                className="rounded p-1.5 text-muted-foreground hover:bg-muted"
                aria-label="Close emoji picker"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
          {activeEmojis.length === 0 ? (
            <div className="flex items-center justify-between gap-2 px-1 py-2 text-xs text-muted-foreground">
              <span>No custom store emojis added yet.</span>
              {canCustomize && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-7 px-2.5 text-xs"
                  onClick={() => {
                    setShowEmojiInsert(false);
                    onOpenCustomize('emojis');
                  }}
                >
                  Add store emoji
                </Button>
              )}
            </div>
          ) : (
            <div className="grid grid-cols-5 gap-1 sm:grid-cols-10">
              {activeEmojis.map((entry) => (
                <button
                  key={entry.emoji}
                  type="button"
                  onClick={() => insertEmoji(entry.emoji)}
                  className="flex h-10 w-full items-center justify-center rounded-lg text-lg transition-transform hover:scale-115 hover:bg-muted active:scale-95 sm:h-9"
                  title={entry.label ? `${entry.label} (${entry.emoji})` : `Insert ${entry.emoji}`}
                >
                  {entry.emoji}
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      <PendingAttachmentList items={items} onRemove={removeItem} />
      {submitting && items.length > 0 && <UploadProgress count={items.length} totalBytes={totalBytes} />}

      {recorder.recording ? (
        <RecordingIndicator
          elapsedMs={recorder.elapsedMs}
          onStop={() => void finishRecording()}
          onCancel={recorder.cancel}
        />
      ) : (
        <div className="rounded-2xl border bg-background/95 shadow-2xs transition-colors focus-within:border-primary/45 focus-within:ring-2 focus-within:ring-primary/15">
          <input
            ref={fileInputRef}
            type="file"
            multiple
            hidden
            accept="image/*,video/*,audio/*,.pdf,.doc,.docx,.xls,.xlsx,.csv,.txt,.zip,.rar,.7z"
            onChange={(event) => {
              if (event.target.files) addFiles(event.target.files);
              event.target.value = '';
            }}
          />

          {/* Full-width Auto-Expanding Textarea */}
          <Textarea
            ref={textareaRef}
            value={body}
            onChange={(event) => setBody(event.target.value)}
            onKeyDown={onKeyDown}
            disabled={!canPost || submitting}
            placeholder={
              canPost
                ? channel.kind === 'announcement' && !replyTo
                  ? 'Write a team update…'
                  : 'Message team…'
                : 'Only managers can post announcements'
            }
            className="min-h-[2.75rem] max-h-40 w-full resize-none border-0 bg-transparent px-3.5 pt-2.5 pb-1 text-base leading-relaxed shadow-none focus-visible:ring-0 focus-visible:ring-offset-0 md:text-sm"
            maxLength={4000}
            rows={1}
            onPaste={(event) => {
              const pasted = Array.from(event.clipboardData?.files ?? []);
              if (pasted.length) {
                event.preventDefault();
                addFiles(pasted);
              }
            }}
          />

          {/* Bottom Composer Toolbar */}
          <div className="flex items-center justify-between gap-2 px-2 pb-2 pt-1">
            <div className="flex items-center gap-0.5 sm:gap-1">
              <Button
                type="button"
                variant={showOpsReplies ? 'secondary' : 'ghost'}
                size="icon"
                className="h-10 w-10 shrink-0 rounded-xl text-muted-foreground hover:text-foreground sm:h-9 sm:w-9"
                disabled={!canPost || submitting}
                onClick={() => {
                  setShowEmojiInsert(false);
                  setShowOpsReplies((v) => !v);
                }}
                title="Quick store responses"
                aria-label="Quick store responses"
              >
                <Sparkles className="h-4 w-4 text-amber-500" />
              </Button>

              <Button
                type="button"
                variant={showEmojiInsert ? 'secondary' : 'ghost'}
                size="icon"
                className="h-10 w-10 shrink-0 rounded-xl text-muted-foreground hover:text-foreground sm:h-9 sm:w-9"
                disabled={!canPost || submitting}
                onClick={() => {
                  setShowOpsReplies(false);
                  setShowEmojiInsert((v) => !v);
                }}
                title="Insert emoji"
                aria-label="Insert emoji"
              >
                <Smile className="h-4 w-4" />
              </Button>

              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="h-10 w-10 shrink-0 rounded-xl text-muted-foreground hover:text-foreground sm:h-9 sm:w-9"
                disabled={!canPost || submitting}
                onClick={() => fileInputRef.current?.click()}
                title="Attach files"
                aria-label="Attach files"
              >
                <Paperclip className="h-4 w-4" />
              </Button>

              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="h-10 w-10 shrink-0 rounded-xl text-muted-foreground hover:text-foreground sm:h-9 sm:w-9"
                disabled={!canPost || submitting}
                onClick={() => void recorder.start()}
                title="Record voice note"
                aria-label="Record voice note"
              >
                <Mic className="h-4 w-4" />
              </Button>

              {items.length > 0 && (
                <span className="ml-1 text-[11px] font-medium tabular-nums text-muted-foreground">
                  {items.length}/{MAX_ATTACHMENTS_PER_MESSAGE}
                </span>
              )}
            </div>

            <div className="flex items-center gap-2.5">
              {body.length > 0 && (
                <span className="text-[11px] tabular-nums text-muted-foreground">
                  {body.length}/4000
                </span>
              )}
              <Button
                type="submit"
                disabled={!canSend}
                className="h-10 gap-1.5 rounded-xl px-3.5 text-xs font-semibold sm:h-9"
                aria-label="Send message"
              >
                <Send className="h-3.5 w-3.5" />
                <span>{submitting ? 'Sending…' : 'Send'}</span>
              </Button>
            </div>
          </div>
        </div>
      )}

      {recorder.error && <p className="mt-1.5 text-[11px] text-destructive">{recorder.error}</p>}

      <div className="mt-1.5 hidden items-center justify-between text-[10px] text-muted-foreground sm:flex">
        <span className="truncate">
          {channel.kind === 'announcement' && !replyTo
            ? 'Managers only · Enter for new line · Ctrl/Cmd + Enter to publish'
            : 'Enter for new line · Ctrl/Cmd + Enter to send · drag & drop up to 48 MB media'}
        </span>
      </div>
    </form>
  );
}

function MessageItem({
  item,
  childrenByParent,
  messageById,
  grouped,
  currentUserId,
  canWrite,
  canModerate,
  canAudit,
  canCustomize,
  storeEmojis,
  onOpenCustomize,
  onReply,
  onEdit,
  onDelete,
  onRequestDeleteReply,
  onRequestDeleteAttachment,
  onRefresh,
  totalMembers,
  editing,
  clearEditing,
  onWorkspaceRain,
}: {
  item: MessageView;
  childrenByParent: Map<string, MessageView[]>;
  messageById: Map<string, MessageView>;
  grouped: boolean;
  currentUserId: string;
  canWrite: boolean;
  canModerate: boolean;
  canAudit: boolean;
  canCustomize: boolean;
  storeEmojis: StoreMessageEmoji[];
  onOpenCustomize: (tab: 'emojis' | 'replies') => void;
  onReply: (target: MessageView) => void;
  onEdit: () => void;
  onDelete: () => void;
  onRequestDeleteReply: (replyId: string) => void;
  onRequestDeleteAttachment: (attachmentId: string) => void;
  onRefresh: () => void;
  totalMembers: number;
  editing: MessageView | null;
  clearEditing: () => void;
  onWorkspaceRain: (emoji: string) => void;
}) {
  const { message } = item;
  const own = message.authorId === currentUserId;
  const canEdit = own && !item.seen;
  const canDelete = own || canModerate;
  const requiresAck = message.requiresAck === 1;
  const directReplies = childrenByParent.get(message.id) ?? [];
  const totalReplyCount = countDescendants(message.id, childrenByParent);
  const articleRef = useRef<HTMLElement>(null);
  const ackStartedRef = useRef(false);
  const [ackPending, setAckPending] = useState(false);
  const [history, setHistory] = useState<MessageRevision[] | null>(null);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerCategory, setPickerCategory] = useState<PickerCategory>('quick');
  const pickerEmojis = buildCategoryEmojis(pickerCategory, storeEmojis);

  // Falling-emoji celebration on the message bubble
  const { drops, observe, celebrate, markSeen } = useReactionRain({
    getElement: () => articleRef.current,
    getHeight: () => articleRef.current?.offsetHeight ?? 160,
    storageKey: message.id,
    // Emojis rain to the sent user when teammates react to their message
    baselineFilter: (_emoji, userId) => own && userId !== currentUserId,
    onRainTrigger: (emoji) => onWorkspaceRain(emoji),
  });

  const [popEmoji, setPopEmoji] = useState<string | null>(null);
  const popTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    observe(message.reactions);
  }, [message.reactions, observe]);

  useEffect(() => () => {
    if (popTimerRef.current) clearTimeout(popTimerRef.current);
  }, []);

  function pop(emoji: string) {
    setPopEmoji(emoji);
    if (popTimerRef.current) clearTimeout(popTimerRef.current);
    popTimerRef.current = setTimeout(() => setPopEmoji(null), 450);
  }

  function handleReactionClick(emoji: string, triggerRainShower = false) {
    const reacted = (message.reactions[emoji] ?? []).includes(currentUserId);
    if (!reacted || triggerRainShower) {
      markSeen(emoji, currentUserId);
      celebrate(emoji);
      pop(emoji);
      onWorkspaceRain(emoji);
    }
    void toggleReaction(message.id, emoji).then((result) => {
      if (!result.ok) toast.error(result.error);
      else onRefresh();
    });
  }

  async function toggleHistory() {
    if (history) {
      setHistory(null);
      return;
    }
    setHistoryLoading(true);
    const result = await getMessageRevisions(message.id);
    setHistoryLoading(false);
    if (!result.ok) return toast.error(result.error);
    setHistory(result.revisions ?? []);
  }

  // Announcement acknowledgment
  useEffect(() => {
    if (!message.requiresAck || item.acknowledged || !articleRef.current) return;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    const recordSeen = () => {
      if (ackStartedRef.current) return;
      ackStartedRef.current = true;
      setAckPending(true);
      void acknowledgeAnnouncement(message.id).then((result) => {
        setAckPending(false);
        if (!result.ok) {
          ackStartedRef.current = false;
          toast.error(result.error);
          retryTimer = setTimeout(recordSeen, 1500);
          return;
        }
        onRefresh();
      });
    };
    if (typeof IntersectionObserver === 'undefined') {
      recordSeen();
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting && entry.intersectionRatio >= 0.5)) recordSeen();
      },
      { threshold: [0.5] },
    );
    observer.observe(articleRef.current);
    return () => {
      observer.disconnect();
      if (retryTimer) clearTimeout(retryTimer);
    };
  }, [item.acknowledged, message.id, message.requiresAck, onRefresh]);

  const hasOverflowActions = canModerate || canEdit || canDelete || Boolean(message.editedAt && (own || canAudit));

  return (
    <article
      ref={articleRef}
      className={cn(
        'group relative flex transition-colors',
        own ? 'justify-end' : 'gap-2 sm:gap-3',
        message.pinned && 'rounded-xl bg-amber-50/60 p-2.5 dark:bg-amber-950/15',
      )}
    >
      {!own &&
        (grouped ? (
          <div className="flex h-8 w-8 shrink-0 items-start justify-center pt-1.5 sm:h-9 sm:w-9">
            <time
              className="text-[10px] tabular-nums leading-tight text-muted-foreground/75 transition-opacity sm:opacity-0 sm:group-hover:opacity-100"
              dateTime={message.createdAt}
            >
              {new Date(message.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
            </time>
          </div>
        ) : (
          <Avatar name={item.authorName} size="sm" className="shrink-0 shadow-2xs sm:h-9 sm:w-9" />
        ))}

      <div
        className={cn(
          'relative min-w-0',
          own
            ? 'flex max-w-[90%] flex-col rounded-2xl rounded-tr-xs border border-primary/20 bg-primary/[0.08] px-3.5 py-2.5 shadow-2xs dark:bg-primary/[0.15] sm:max-w-[75%]'
            : 'max-w-[90%] rounded-2xl rounded-tl-xs border border-border/80 bg-card px-3.5 py-2.5 shadow-2xs sm:max-w-[78%]',
        )}
      >
        {!grouped && (
          <div className={cn('flex flex-wrap items-baseline gap-x-2 gap-y-0.5', own && 'justify-end')}>
            <span className="text-xs font-semibold sm:text-sm">{item.authorName}</span>
            <time className="text-[10px] tabular-nums text-muted-foreground sm:text-[11px]" dateTime={message.createdAt}>
              {new Date(message.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
            </time>
            {message.editedAt && <span className="text-[10px] text-muted-foreground">(edited)</span>}
            {message.pinned ? (
              <Badge variant="warning" className="px-1.5 py-0 text-[10px]">
                <Pin className="mr-1 h-2.5 w-2.5" /> pinned
              </Badge>
            ) : null}
          </div>
        )}

        {editing ? (
          <EditBox
            messageId={message.id}
            initial={message.body}
            onCancel={clearEditing}
            onSaved={() => {
              clearEditing();
              onRefresh();
            }}
          />
        ) : message.body ? (
          <p className="mt-0.5 whitespace-pre-wrap break-words text-sm leading-relaxed text-foreground/95">
            {message.body}
          </p>
        ) : null}

        {!editing && item.attachments.length > 0 && (
          <MessageAttachments
            attachments={item.attachments}
            canModerate={own || canModerate}
            onDelete={onRequestDeleteAttachment}
          />
        )}

        {/* Reactions & Touch-Friendly Action Row */}
        <div className={cn('mt-2 flex flex-wrap items-center gap-1.5', own && 'justify-end')}>
          {Object.entries(message.reactions)
            .sort(([, a], [, b]) => b.length - a.length)
            .map(([emoji, users]) => {
              const reacted = users.includes(currentUserId);
              return (
                <button
                  key={emoji}
                  type="button"
                  disabled={!canWrite}
                  title={`${users.length} reaction${users.length === 1 ? '' : 's'} (click to celebrate)`}
                  onClick={() => handleReactionClick(emoji)}
                  className={cn(
                    'inline-flex min-h-[34px] items-center rounded-full border px-2.5 py-0.5 text-xs transition-colors hover:bg-muted active:scale-95 sm:min-h-[28px] sm:px-2',
                    reacted ? 'border-primary/50 bg-primary/15 font-semibold text-primary' : 'bg-background/90',
                  )}
                >
                  <span className={cn(popEmoji === emoji && 'reaction-chip-pop')}>{emoji}</span>
                  <span className="ml-1 text-[11px] tabular-nums text-muted-foreground">{users.length}</span>
                </button>
              );
            })}

          {canWrite && !pickerOpen && (
            <button
              type="button"
              onClick={() => setPickerOpen(true)}
              aria-label="Add reaction or make emojis rain"
              className="inline-flex min-h-[34px] items-center gap-1 rounded-full border border-dashed bg-background/70 px-2.5 py-0.5 text-[11px] text-muted-foreground transition-colors hover:bg-muted hover:text-foreground sm:min-h-[28px] sm:px-2"
            >
              <SmilePlus className="h-3.5 w-3.5" />
              <span>React</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => onReply(item)}
            disabled={!canWrite}
            className="inline-flex min-h-[34px] items-center gap-1 rounded-full border bg-background/70 px-2.5 py-0.5 text-[11px] text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-50 sm:min-h-[28px] sm:px-2"
          >
            <Reply className="h-3 w-3" />
            <span>Reply{totalReplyCount > 0 ? ` · ${totalReplyCount}` : ''}</span>
          </button>

          {hasOverflowActions && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button
                  type="button"
                  aria-label="More message actions"
                  className="inline-flex h-8 w-8 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground sm:h-7 sm:w-7"
                >
                  <MoreHorizontal className="h-3.5 w-3.5" />
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align={own ? 'end' : 'start'} className="w-44">
                <DropdownMenuItem
                  onClick={() => {
                    onWorkspaceRain('🎉');
                    celebrate('🎉');
                  }}
                >
                  <PartyPopper className="mr-2 h-3.5 w-3.5 text-primary" /> Rain emojis
                </DropdownMenuItem>
                {canModerate && (
                  <DropdownMenuItem
                    onClick={() =>
                      void togglePin(message.id).then((result) => {
                        if (!result.ok) toast.error(result.error);
                        else onRefresh();
                      })
                    }
                  >
                    {message.pinned ? (
                      <>
                        <PinOff className="mr-2 h-3.5 w-3.5" /> Unpin message
                      </>
                    ) : (
                      <>
                        <Pin className="mr-2 h-3.5 w-3.5" /> Pin message
                      </>
                    )}
                  </DropdownMenuItem>
                )}
                {canEdit && (
                  <DropdownMenuItem onClick={onEdit}>
                    <Edit3 className="mr-2 h-3.5 w-3.5" /> Edit message
                  </DropdownMenuItem>
                )}
                {message.editedAt && (own || canAudit) && (
                  <DropdownMenuItem onClick={() => void toggleHistory()}>
                    <History className="mr-2 h-3.5 w-3.5" /> {historyLoading ? 'Loading…' : history ? 'Hide history' : 'View history'}
                  </DropdownMenuItem>
                )}
                {canDelete && (
                  <>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem onClick={onDelete} className="text-destructive focus:text-destructive">
                      <Trash2 className="mr-2 h-3.5 w-3.5" /> Delete message
                    </DropdownMenuItem>
                  </>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          )}

          {own && item.seen && (
            <span className="inline-flex items-center gap-1 px-1 text-[10px] text-muted-foreground">
              <ShieldCheck className="h-3 w-3" /> Seen
            </span>
          )}

          {requiresAck && !item.acknowledged && (
            <span className="inline-flex items-center gap-1 px-1 text-[10px] text-amber-700 dark:text-amber-400">
              <Bell className="h-3 w-3" /> {ackPending ? 'Recording…' : 'Ack required'}
            </span>
          )}

          {requiresAck && item.acknowledged && (
            <span className="inline-flex items-center gap-1 px-1 text-[10px] text-emerald-600 dark:text-emerald-400">
              <Check className="h-3 w-3" /> Seen
            </span>
          )}

          {requiresAck && item.acknowledgmentCount !== undefined && totalMembers > 0 && (
            <span
              className="inline-flex items-center gap-1 rounded-full border border-border/70 px-1.5 py-0.5 text-[10px] tabular-nums text-muted-foreground"
              title="Announcement visibility acknowledgments"
            >
              <CheckCheck className="h-3 w-3" /> {item.acknowledgmentCount}/{totalMembers}
            </span>
          )}
        </div>

        {/* Expanded Categorized Reaction & Rain Picker */}
        {pickerOpen && (
          <div className="z-30 mt-2 inline-flex flex-col rounded-xl border bg-card p-2.5 shadow-lg animate-in fade-in zoom-in-95">
            <div className="mb-2 flex items-center justify-between gap-2 border-b pb-1.5 text-xs">
              <div className="scroll-thin flex gap-1 overflow-x-auto font-medium">
                {(['quick', 'celebrate', 'ops', 'store'] as const).map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setPickerCategory(cat)}
                    className={cn(
                      'shrink-0 rounded-md px-2 py-0.5 capitalize transition',
                      pickerCategory === cat
                        ? 'bg-primary font-semibold text-primary-foreground'
                        : 'text-muted-foreground hover:bg-muted',
                    )}
                  >
                    {cat === 'store' ? `Store (${storeEmojis.length})` : cat}
                  </button>
                ))}
              </div>
              <button
                type="button"
                onClick={() => setPickerOpen(false)}
                className="rounded p-1 text-muted-foreground hover:bg-muted"
                aria-label="Close picker"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>

            {pickerEmojis.length === 0 ? (
              <p className="px-1 py-2 text-xs text-muted-foreground">No custom store emojis yet.</p>
            ) : (
              <div className="grid grid-cols-5 gap-1">
                {pickerEmojis.map((entry) => (
                  <button
                    key={entry.emoji}
                    type="button"
                    disabled={!canWrite}
                    onClick={() => {
                      setPickerOpen(false);
                      handleReactionClick(entry.emoji, true);
                    }}
                    title={
                      entry.label
                        ? `${entry.label} (${entry.emoji}) — click to react & rain`
                        : `React with ${entry.emoji} and make emojis rain`
                    }
                    className="flex h-9 w-9 items-center justify-center rounded-lg text-lg transition-transform hover:scale-125 hover:bg-muted active:scale-95"
                  >
                    {entry.emoji}
                  </button>
                ))}
              </div>
            )}

            <div className="mt-2 flex items-center justify-between gap-2 border-t pt-2">
              {canCustomize ? (
                <button
                  type="button"
                  onClick={() => {
                    setPickerOpen(false);
                    onOpenCustomize('emojis');
                  }}
                  className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium text-muted-foreground hover:bg-muted hover:text-foreground"
                >
                  <Settings2 className="h-3 w-3" /> Manage emojis
                </button>
              ) : (
                <span />
              )}
              <button
                type="button"
                onClick={() => {
                  setPickerOpen(false);
                  onWorkspaceRain(pickerEmojis[0]?.emoji ?? EMOJI_PALETTES.quick[0]);
                  toast.success('Emoji rain shower! 🎉');
                }}
                className="inline-flex items-center gap-1 rounded-md bg-primary/10 px-2.5 py-1 text-xs font-semibold text-primary hover:bg-primary/20"
              >
                <PartyPopper className="h-3.5 w-3.5" /> Make rain shower
              </button>
            </div>
          </div>
        )}

        {history && (
          <div className="mt-2 rounded-lg border bg-muted/20 p-2.5 text-xs">
            <div className="mb-1 text-[11px] font-semibold text-foreground">Edit history</div>
            <div className="space-y-1.5">
              {history.map((rev) => (
                <div key={rev.id} className="border-l-2 border-primary/30 pl-2">
                  <div className="text-[10px] tabular-nums text-muted-foreground">
                    v{rev.version} · {new Date(rev.createdAt).toLocaleTimeString()}
                  </div>
                  <p className="whitespace-pre-wrap break-words text-[11px]">{rev.body}</p>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Threaded replies (unlimited recursive depth) */}
        {directReplies.length > 0 && (
          <div
            className={cn(
              'mt-2.5 space-y-2 border-l-2 border-primary/25 pl-2.5 sm:pl-3',
              own && 'border-primary/30',
            )}
          >
            {directReplies.map((reply) => (
              <ReplyItem
                key={reply.message.id}
                item={reply}
                parentItem={item}
                childrenByParent={childrenByParent}
                messageById={messageById}
                depth={1}
                visitedIds={new Set([item.message.id])}
                currentUserId={currentUserId}
                canWrite={canWrite}
                canModerate={canModerate}
                canCustomize={canCustomize}
                storeEmojis={storeEmojis}
                onOpenCustomize={onOpenCustomize}
                onReply={onReply}
                onDelete={onRequestDeleteReply}
                onDeleteAttachment={onRequestDeleteAttachment}
                onRefresh={onRefresh}
                onWorkspaceRain={onWorkspaceRain}
              />
            ))}
          </div>
        )}

        {/* Bubble Reaction Rain */}
        {drops.length > 0 && <ReactionRain drops={drops} />}
      </div>

      {own &&
        (grouped ? (
          <div className="ml-2 hidden h-8 w-8 shrink-0 sm:block" />
        ) : (
          <Avatar name={item.authorName} size="sm" className="ml-2 hidden shrink-0 shadow-2xs sm:inline-flex" />
        ))}
    </article>
  );
}

function ReplyItem({
  item,
  parentItem,
  childrenByParent,
  messageById,
  depth,
  visitedIds,
  currentUserId,
  canWrite,
  canModerate,
  canCustomize,
  storeEmojis,
  onOpenCustomize,
  onReply,
  onDelete,
  onDeleteAttachment,
  onRefresh,
  onWorkspaceRain,
}: {
  item: MessageView;
  parentItem?: MessageView;
  childrenByParent: Map<string, MessageView[]>;
  messageById: Map<string, MessageView>;
  depth: number;
  visitedIds: Set<string>;
  currentUserId: string;
  canWrite: boolean;
  canModerate: boolean;
  canCustomize: boolean;
  storeEmojis: StoreMessageEmoji[];
  onOpenCustomize: (tab: 'emojis' | 'replies') => void;
  onReply: (target: MessageView) => void;
  onDelete: (replyId: string) => void;
  onDeleteAttachment: (attachmentId: string) => void;
  onRefresh: () => void;
  onWorkspaceRain: (emoji: string) => void;
}) {
  const own = item.message.authorId === currentUserId;
  const canEdit = own && !item.seen;
  const canDelete = own || canModerate;
  const [editing, setEditing] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  const nextVisited = useMemo(() => {
    const next = new Set(visitedIds);
    next.add(item.message.id);
    return next;
  }, [visitedIds, item.message.id]);

  const childReplies = (childrenByParent.get(item.message.id) ?? []).filter(
    (child) => !nextVisited.has(child.message.id),
  );
  const nestedCount = countDescendants(item.message.id, childrenByParent);
  const resolvedParent = parentItem ?? (item.message.parentId ? messageById.get(item.message.parentId) : undefined);

  const { drops, observe, celebrate, markSeen } = useReactionRain({
    getElement: () => rootRef.current,
    getHeight: () => rootRef.current?.offsetHeight ?? 90,
    storageKey: item.message.id,
    baselineFilter: (_emoji, userId) => own && userId !== currentUserId,
    onRainTrigger: (emoji) => onWorkspaceRain(emoji),
  });

  const [popEmoji, setPopEmoji] = useState<string | null>(null);
  const popTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);

  const replyQuickEmojis = useMemo(() => {
    const merged = new Map<string, { emoji: string; label?: string }>();
    for (const entry of storeEmojis) {
      merged.set(entry.emoji, { emoji: entry.emoji, label: entry.label || 'Store emoji' });
    }
    for (const glyph of EMOJI_PALETTES.quick) {
      if (!merged.has(glyph)) merged.set(glyph, { emoji: glyph });
    }
    return Array.from(merged.values()).slice(0, 12);
  }, [storeEmojis]);

  useEffect(() => {
    observe(item.message.reactions);
  }, [item.message.reactions, observe]);

  useEffect(() => () => {
    if (popTimerRef.current) clearTimeout(popTimerRef.current);
  }, []);

  function pop(emoji: string) {
    setPopEmoji(emoji);
    if (popTimerRef.current) clearTimeout(popTimerRef.current);
    popTimerRef.current = setTimeout(() => setPopEmoji(null), 450);
  }

  function handleReaction(emoji: string) {
    const reacted = (item.message.reactions[emoji] ?? []).includes(currentUserId);
    if (!reacted) {
      markSeen(emoji, currentUserId);
      celebrate(emoji);
      pop(emoji);
      onWorkspaceRain(emoji);
    }
    void toggleReaction(item.message.id, emoji).then(onRefresh);
  }

  const indentClass =
    depth <= 1
      ? 'mt-2 space-y-2 border-l-2 border-primary/20 pl-2 sm:pl-2.5'
      : depth === 2
        ? 'mt-1.5 space-y-1.5 border-l-2 border-border pl-1.5 sm:pl-2'
        : 'mt-1.5 space-y-1.5 border-l border-border/70 pl-1.5';

  return (
    <div ref={rootRef} className="min-w-0 space-y-1.5">
      <div className="flex min-w-0 items-start gap-2">
        <Avatar name={item.authorName} size="xs" className="mt-0.5 shrink-0" />
        <div
          className={cn(
            'relative min-w-0 flex-1 rounded-xl px-2.5 py-1.5',
            own
              ? 'border border-primary/20 bg-primary/[0.08] dark:bg-primary/[0.15]'
              : 'bg-muted/50',
          )}
        >
          <div className="flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5">
            <span className="text-[11px] font-semibold">{item.authorName}</span>
            {depth >= 2 && resolvedParent && (
              <span className="inline-flex items-center gap-0.5 text-[10px] font-medium text-primary/85">
                <Reply className="h-2.5 w-2.5" />
                @{resolvedParent.authorName}
              </span>
            )}
            <time className="text-[9px] tabular-nums text-muted-foreground">
              {new Date(item.message.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
            </time>
            {item.message.editedAt && <span className="text-[9px] text-muted-foreground">(edited)</span>}
          </div>

          {editing ? (
            <EditBox
              messageId={item.message.id}
              initial={item.message.body}
              onCancel={() => setEditing(false)}
              onSaved={() => {
                setEditing(false);
                onRefresh();
              }}
            />
          ) : item.message.body ? (
            <p className="whitespace-pre-wrap break-words text-xs text-foreground/90">{item.message.body}</p>
          ) : null}

          {item.attachments.length > 0 && (
            <MessageAttachments
              attachments={item.attachments}
              canModerate={own || canModerate}
              onDelete={onDeleteAttachment}
            />
          )}

          <div className="mt-1 flex flex-wrap items-center gap-1">
            {Object.entries(item.message.reactions)
              .sort(([, a], [, b]) => b.length - a.length)
              .map(([emoji, users]) => {
                const reacted = users.includes(currentUserId);
                return (
                  <button
                    key={emoji}
                    type="button"
                    disabled={!canWrite}
                    onClick={() => handleReaction(emoji)}
                    className={cn(
                      'rounded-full border px-1.5 py-0.5 text-[11px] hover:bg-muted disabled:opacity-50',
                      reacted && 'border-primary/40 bg-primary/15 font-semibold text-primary',
                    )}
                  >
                    <span className={cn(popEmoji === emoji && 'reaction-chip-pop')}>{emoji}</span>
                    <span className="ml-0.5 text-[10px] tabular-nums text-muted-foreground">{users.length}</span>
                  </button>
                );
              })}

            {canWrite && !pickerOpen && (
              <button
                type="button"
                onClick={() => setPickerOpen(true)}
                className="inline-flex min-h-[26px] items-center rounded-full border border-dashed px-1.5 py-0.5 text-[10px] text-muted-foreground hover:bg-muted"
                aria-label="Add reaction"
              >
                <SmilePlus className="h-3 w-3" />
              </button>
            )}

            <button
              type="button"
              onClick={() => onReply(item)}
              disabled={!canWrite}
              className="inline-flex min-h-[26px] items-center gap-1 rounded-full border bg-background/70 px-2 py-0.5 text-[10px] text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-50"
              aria-label={`Reply to ${item.authorName}`}
            >
              <Reply className="h-2.5 w-2.5" />
              <span>Reply{childReplies.length > 0 ? ` · ${childReplies.length}` : ''}</span>
            </button>

            {canEdit && (
              <button
                type="button"
                onClick={() => setEditing(true)}
                className="rounded p-1 text-muted-foreground hover:text-foreground"
                aria-label="Edit reply"
              >
                <Edit3 className="h-3 w-3" />
              </button>
            )}

            {canDelete && (
              <button
                type="button"
                onClick={() => onDelete(item.message.id)}
                className="rounded p-1 text-muted-foreground hover:text-destructive"
                aria-label="Delete reply"
              >
                <Trash2 className="h-3 w-3" />
              </button>
            )}
          </div>

          {pickerOpen && (
            <div className="mt-1.5 flex flex-wrap items-center gap-1 rounded-xl border bg-background p-1.5 shadow-sm">
              {replyQuickEmojis.map((entry) => (
                <button
                  key={entry.emoji}
                  type="button"
                  disabled={!canWrite}
                  onClick={() => {
                    setPickerOpen(false);
                    handleReaction(entry.emoji);
                  }}
                  title={entry.label ? `${entry.label} (${entry.emoji})` : `React ${entry.emoji}`}
                  className="rounded-lg px-1.5 py-0.5 text-sm transition-transform hover:scale-120 hover:bg-muted disabled:opacity-50"
                >
                  {entry.emoji}
                </button>
              ))}
              {canCustomize && (
                <button
                  type="button"
                  onClick={() => {
                    setPickerOpen(false);
                    onOpenCustomize('emojis');
                  }}
                  className="rounded-md px-1.5 py-0.5 text-[10px] font-medium text-primary hover:bg-primary/10"
                >
                  Manage
                </button>
              )}
              <button
                type="button"
                onClick={() => setPickerOpen(false)}
                className="ml-auto rounded-full p-1 text-muted-foreground hover:bg-muted"
                aria-label="Close"
              >
                <X className="h-3 w-3" />
              </button>
            </div>
          )}

          {drops.length > 0 && <ReactionRain drops={drops} />}
        </div>
      </div>

      {childReplies.length > 0 && (
        <div className={indentClass}>
          {depth >= 2 && (
            <button
              type="button"
              onClick={() => setCollapsed((v) => !v)}
              className="inline-flex items-center gap-1 text-[10px] font-medium text-muted-foreground hover:text-foreground"
            >
              {collapsed ? <ChevronRight className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
              <span>
                {collapsed
                  ? `Show ${nestedCount} nested ${nestedCount === 1 ? 'reply' : 'replies'}`
                  : `Hide ${nestedCount === 1 ? 'reply' : 'replies'}`}
              </span>
            </button>
          )}
          {!collapsed &&
            childReplies.map((child) => (
              <ReplyItem
                key={child.message.id}
                item={child}
                parentItem={item}
                childrenByParent={childrenByParent}
                messageById={messageById}
                depth={depth + 1}
                visitedIds={nextVisited}
                currentUserId={currentUserId}
                canWrite={canWrite}
                canModerate={canModerate}
                canCustomize={canCustomize}
                storeEmojis={storeEmojis}
                onOpenCustomize={onOpenCustomize}
                onReply={onReply}
                onDelete={onDelete}
                onDeleteAttachment={onDeleteAttachment}
                onRefresh={onRefresh}
                onWorkspaceRain={onWorkspaceRain}
              />
            ))}
        </div>
      )}
    </div>
  );
}

function EditBox({
  messageId,
  initial,
  onCancel,
  onSaved,
}: {
  messageId: string;
  initial: string;
  onCancel: () => void;
  onSaved: () => void;
}) {
  const [body, setBody] = useState(initial);
  const [saving, setSaving] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 140)}px`;
  }, [body]);

  async function save() {
    if (saving || !body.trim()) return;
    setSaving(true);
    const result = await editMessage(messageId, body);
    setSaving(false);
    if (!result.ok) toast.error(result.error);
    else onSaved();
  }

  return (
    <div className="mt-1.5 space-y-1.5">
      <Textarea
        ref={textareaRef}
        value={body}
        onChange={(event) => setBody(event.target.value)}
        onKeyDown={(event) => {
          if ((event.metaKey || event.ctrlKey) && event.key === 'Enter' && !event.nativeEvent.isComposing) {
            event.preventDefault();
            void save();
          } else if (event.key === 'Escape') {
            event.preventDefault();
            onCancel();
          }
        }}
        className="min-h-[3.5rem] max-h-36 resize-none rounded-lg text-xs"
        maxLength={4000}
      />
      <div className="flex items-center justify-between gap-2">
        <span className="text-[10px] text-muted-foreground">Enter for new line · Ctrl/Cmd + Enter to save</span>
        <div className="flex gap-1.5">
          <Button type="button" size="sm" variant="ghost" className="h-7 px-2 text-xs" onClick={onCancel}>
            Cancel
          </Button>
          <Button type="button" size="sm" className="h-7 px-2.5 text-xs" disabled={saving || !body.trim()} onClick={save}>
            {saving ? 'Saving…' : 'Save'}
          </Button>
        </div>
      </div>
    </div>
  );
}

function NewChannelDialog({ onCreated }: { onCreated: (channelId: string) => void }) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [submitting, setSubmitting] = useState(false);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (name.trim().length < 2 || submitting) return;
    setSubmitting(true);
    const result = await createChannel({ name, description });
    setSubmitting(false);
    if (!result.ok) {
      toast.error(result.error);
      return;
    }
    if (!result.channelId) {
      toast.error('Could not create channel.');
      return;
    }
    toast.success(`Channel #${name.trim()} ready`);
    setName('');
    setDescription('');
    setOpen(false);
    onCreated(result.channelId);
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <button
          type="button"
          className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          aria-label="Create store channel"
          title="New channel"
        >
          <Plus className="h-4 w-4" />
        </button>
      </DialogTrigger>
      <DialogContent className="rounded-t-2xl sm:max-w-md sm:rounded-2xl">
        <DialogHeader>
          <DialogTitle className="text-base font-semibold">New store channel</DialogTitle>
          <DialogDescription className="text-xs">
            Create an operational room (e.g. Inventory Ops, Cashier Desk, Online Orders).
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="space-y-3 pt-1">
          <div>
            <label htmlFor="new-channel-name" className="mb-1 block text-xs font-medium">
              Channel name
            </label>
            <Input
              id="new-channel-name"
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder="e.g. Stockroom & Receiving"
              maxLength={48}
              required
            />
          </div>
          <div>
            <label htmlFor="new-channel-desc" className="mb-1 block text-xs font-medium">
              Topic (optional)
            </label>
            <Input
              id="new-channel-desc"
              value={description}
              onChange={(event) => setDescription(event.target.value)}
              placeholder="What this room coordinates…"
              maxLength={160}
            />
          </div>
          <DialogFooter className="pt-2">
            <Button type="button" variant="ghost" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={submitting || name.trim().length < 2}>
              {submitting ? 'Creating…' : 'Create channel'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function NewDirectDialog({ targets, onStarted }: { targets: DirectTarget[]; onStarted: (channelId: string) => void }) {
  const [open, setOpen] = useState(false);
  const [targetId, setTargetId] = useState(targets[0]?.id ?? '');
  const [submitting, setSubmitting] = useState(false);
  if (!targets.length) return null;
  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!targetId || submitting) return;
    setSubmitting(true);
    const result = await startDirectConversation(targetId);
    setSubmitting(false);
    if (!result.ok) return toast.error(result.error);
    if (!result.channelId) return toast.error('Could not start conversation.');
    setOpen(false);
    onStarted(result.channelId);
  }
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <button
          type="button"
          className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          aria-label="Start a direct message"
          title="New direct message"
        >
          <UserPlus className="h-4 w-4" />
        </button>
      </DialogTrigger>
      <DialogContent className="rounded-t-2xl sm:max-w-md sm:rounded-2xl">
        <DialogHeader>
          <DialogTitle className="text-base font-semibold">New direct message</DialogTitle>
          <DialogDescription className="text-xs">Choose a teammate to start a private conversation.</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="space-y-3 pt-1">
          <label className="sr-only" htmlFor="direct-target">
            Employee
          </label>
          <select
            id="direct-target"
            value={targetId}
            onChange={(event) => setTargetId(event.target.value)}
            className="h-10 w-full rounded-xl border border-input bg-background px-3 text-sm focus:outline-none focus:ring-2 focus:ring-primary"
          >
            {targets.map((target) => (
              <option key={target.id} value={target.id}>
                {target.name} · {target.email} ({target.role})
              </option>
            ))}
          </select>
          <DialogFooter className="pt-2">
            <Button type="button" variant="ghost" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={submitting}>
              {submitting ? 'Opening…' : 'Open chat'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function AuditPreview({ audit }: { audit: AuditView[] }) {
  const [open, setOpen] = useState(false);
  return (
    <Card className="rounded-xl">
      <CardHeader className="flex-row items-center justify-between space-y-0 p-4">
        <div>
          <CardTitle className="flex items-center gap-2 text-xs font-semibold sm:text-sm">
            <ShieldCheck className="h-4 w-4 text-primary" /> Recent messaging audit
          </CardTitle>
          <CardDescription className="text-[11px]">
            Administrator-only history. Message bodies are never duplicated here.
          </CardDescription>
        </div>
        <div className="flex items-center gap-2">
          <Badge variant="outline" className="text-[10px] tabular-nums">
            {audit.length} events
          </Badge>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-8 w-8 p-0"
            onClick={() => setOpen((value) => !value)}
            aria-expanded={open}
            aria-label={open ? 'Collapse audit trail' : 'Expand audit trail'}
          >
            <ChevronDown className={cn('h-4 w-4 transition-transform', open && 'rotate-180')} />
          </Button>
        </div>
      </CardHeader>
      {open && (
        <CardContent className="px-4 pb-4 pt-0">
          <div className="divide-y rounded-lg border text-xs">
            {audit.map((entry) => (
              <div key={entry.id} className="flex items-center justify-between gap-3 px-3 py-2 text-[11px]">
                <span>
                  <strong>{entry.actorName}</strong> {entry.action.replace(/[._]/g, ' ')}{' '}
                  {entry.messageId ? 'a message' : entry.channelId ? 'a channel' : 'messaging data'}
                </span>
                <time className="shrink-0 tabular-nums text-muted-foreground">
                  {new Date(entry.createdAt).toLocaleTimeString()}
                </time>
              </div>
            ))}
          </div>
        </CardContent>
      )}
    </Card>
  );
}

const SUGGESTED_CUSTOM_EMOJIS = ['🛍️', '📣', '🧾', '⏰', '🎁', '💳', '🧹', '💎'] as const;

function StoreMessagingCustomizeDialog({
  open,
  tab,
  onTabChange,
  onOpenChange,
  storeEmojis,
  quickReplies,
  onChanged,
  onRequestDeleteEmoji,
  onRequestDeleteQuickReply,
}: {
  open: boolean;
  tab: 'emojis' | 'replies';
  onTabChange: (tab: 'emojis' | 'replies') => void;
  onOpenChange: (open: boolean) => void;
  storeEmojis: StoreMessageEmoji[];
  quickReplies: StoreQuickReply[];
  onChanged: () => void;
  onRequestDeleteEmoji: (item: StoreMessageEmoji) => void;
  onRequestDeleteQuickReply: (item: StoreQuickReply) => void;
}) {
  const [newEmoji, setNewEmoji] = useState('');
  const [newEmojiLabel, setNewEmojiLabel] = useState('');
  const [newEmojiCategory, setNewEmojiCategory] = useState<EmojiCategory>('ops');
  const [emojiBusy, setEmojiBusy] = useState(false);

  const [editingEmojiId, setEditingEmojiId] = useState<string | null>(null);
  const [editEmojiGlyph, setEditEmojiGlyph] = useState('');
  const [editEmojiLabel, setEditEmojiLabel] = useState('');
  const [editEmojiCategory, setEditEmojiCategory] = useState<EmojiCategory>('ops');

  const [newReplyTitle, setNewReplyTitle] = useState('');
  const [newReplyBody, setNewReplyBody] = useState('');
  const [replyBusy, setReplyBusy] = useState(false);

  const [editingReplyId, setEditingReplyId] = useState<string | null>(null);
  const [editReplyTitle, setEditReplyTitle] = useState('');
  const [editReplyBody, setEditReplyBody] = useState('');

  async function addEmoji(event: React.FormEvent) {
    event.preventDefault();
    if (!newEmoji.trim() || emojiBusy) return;
    setEmojiBusy(true);
    const result = await createStoreEmojiAction({
      emoji: newEmoji.trim(),
      label: newEmojiLabel.trim(),
      category: newEmojiCategory,
    });
    setEmojiBusy(false);
    if (!result.ok) {
      toast.error(result.error);
      return;
    }
    toast.success(`Added ${result.item?.emoji ?? newEmoji.trim()} to store emojis`);
    setNewEmoji('');
    setNewEmojiLabel('');
    onChanged();
  }

  async function saveEditEmoji(id: string) {
    if (!editEmojiGlyph.trim() || emojiBusy) return;
    setEmojiBusy(true);
    const result = await updateStoreEmojiAction(id, {
      emoji: editEmojiGlyph.trim(),
      label: editEmojiLabel.trim(),
      category: editEmojiCategory,
    });
    setEmojiBusy(false);
    if (!result.ok) {
      toast.error(result.error);
      return;
    }
    toast.success('Store emoji updated');
    setEditingEmojiId(null);
    onChanged();
  }

  async function addReply(event: React.FormEvent) {
    event.preventDefault();
    if (!newReplyTitle.trim() || !newReplyBody.trim() || replyBusy) return;
    setReplyBusy(true);
    const result = await createQuickReplyAction({
      title: newReplyTitle.trim(),
      body: newReplyBody.trim(),
    });
    setReplyBusy(false);
    if (!result.ok) {
      toast.error(result.error);
      return;
    }
    toast.success('Quick response added');
    setNewReplyTitle('');
    setNewReplyBody('');
    onChanged();
  }

  async function saveEditReply(id: string) {
    if (!editReplyTitle.trim() || !editReplyBody.trim() || replyBusy) return;
    setReplyBusy(true);
    const result = await updateQuickReplyAction(id, {
      title: editReplyTitle.trim(),
      body: editReplyBody.trim(),
    });
    setReplyBusy(false);
    if (!result.ok) {
      toast.error(result.error);
      return;
    }
    toast.success('Quick response updated');
    setEditingReplyId(null);
    onChanged();
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[88dvh] overflow-y-auto rounded-t-2xl sm:max-w-xl sm:rounded-2xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-base font-semibold">
            <Settings2 className="h-4 w-4 text-primary" /> Store messaging kit
          </DialogTitle>
          <DialogDescription className="text-xs">
            Customize shared store emojis and reusable quick responses for this store’s team.
          </DialogDescription>
        </DialogHeader>

        <div className="flex items-center gap-1 rounded-lg border bg-muted/40 p-1 text-xs">
          <button
            type="button"
            onClick={() => onTabChange('emojis')}
            className={cn(
              'flex-1 rounded-md px-3 py-1.5 font-medium transition',
              tab === 'emojis' ? 'bg-background text-foreground shadow-2xs' : 'text-muted-foreground hover:text-foreground',
            )}
          >
            Store emojis ({storeEmojis.length})
          </button>
          <button
            type="button"
            onClick={() => onTabChange('replies')}
            className={cn(
              'flex-1 rounded-md px-3 py-1.5 font-medium transition',
              tab === 'replies' ? 'bg-background text-foreground shadow-2xs' : 'text-muted-foreground hover:text-foreground',
            )}
          >
            Quick responses ({quickReplies.length})
          </button>
        </div>

        {tab === 'emojis' ? (
          <div className="space-y-4">
            <form onSubmit={addEmoji} className="space-y-3 rounded-xl border bg-muted/20 p-3">
              <div className="grid gap-2.5 sm:grid-cols-[5.5rem_1fr_7.5rem]">
                <div>
                  <label htmlFor="custom-emoji-glyph" className="mb-1 block text-[11px] font-medium">
                    Emoji
                  </label>
                  <Input
                    id="custom-emoji-glyph"
                    value={newEmoji}
                    onChange={(event) => setNewEmoji(event.target.value)}
                    placeholder="🛍️"
                    maxLength={12}
                    className="h-9 text-center text-base"
                    required
                  />
                </div>
                <div>
                  <label htmlFor="custom-emoji-label" className="mb-1 block text-[11px] font-medium">
                    Label (optional)
                  </label>
                  <Input
                    id="custom-emoji-label"
                    value={newEmojiLabel}
                    onChange={(event) => setNewEmojiLabel(event.target.value)}
                    placeholder="e.g. Curbside pickup"
                    maxLength={40}
                    className="h-9 text-xs"
                  />
                </div>
                <div>
                  <label htmlFor="custom-emoji-category" className="mb-1 block text-[11px] font-medium">
                    Category
                  </label>
                  <select
                    id="custom-emoji-category"
                    value={newEmojiCategory}
                    onChange={(event) => setNewEmojiCategory(event.target.value as EmojiCategory)}
                    className="h-9 w-full rounded-md border border-input bg-background px-2 text-xs focus:outline-none focus:ring-2 focus:ring-primary"
                  >
                    <option value="ops">Ops</option>
                    <option value="quick">Quick</option>
                    <option value="celebrate">Celebrate</option>
                  </select>
                </div>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1">
                  <span className="text-[11px] text-muted-foreground">Suggestions:</span>
                  {SUGGESTED_CUSTOM_EMOJIS.map((glyph) => (
                    <button
                      key={glyph}
                      type="button"
                      onClick={() => setNewEmoji(glyph)}
                      className="rounded-md px-1.5 py-0.5 text-base hover:bg-muted"
                      title={`Use ${glyph}`}
                    >
                      {glyph}
                    </button>
                  ))}
                </div>
                <Button type="submit" size="sm" disabled={emojiBusy || !newEmoji.trim()}>
                  <Plus className="mr-1 h-3.5 w-3.5" /> Add emoji
                </Button>
              </div>
            </form>

            {storeEmojis.length === 0 ? (
              <p className="py-4 text-center text-xs text-muted-foreground">
                No custom emojis yet. Add emojis your store team uses often for one-tap reactions and rain celebrations.
              </p>
            ) : (
              <div className="divide-y rounded-xl border">
                {storeEmojis.map((entry) => {
                  const isEditing = editingEmojiId === entry.id;
                  return (
                    <div key={entry.id} className="p-3">
                      {isEditing ? (
                        <div className="space-y-2">
                          <div className="grid gap-2 sm:grid-cols-[5rem_1fr_7rem]">
                            <Input
                              value={editEmojiGlyph}
                              onChange={(event) => setEditEmojiGlyph(event.target.value)}
                              maxLength={12}
                              className="h-8 text-center text-base"
                              aria-label="Edit emoji"
                            />
                            <Input
                              value={editEmojiLabel}
                              onChange={(event) => setEditEmojiLabel(event.target.value)}
                              placeholder="Optional label"
                              maxLength={40}
                              className="h-8 text-xs"
                              aria-label="Edit label"
                            />
                            <select
                              value={editEmojiCategory}
                              onChange={(event) => setEditEmojiCategory(event.target.value as EmojiCategory)}
                              className="h-8 rounded-md border border-input bg-background px-2 text-xs"
                              aria-label="Edit category"
                            >
                              <option value="ops">Ops</option>
                              <option value="quick">Quick</option>
                              <option value="celebrate">Celebrate</option>
                            </select>
                          </div>
                          <div className="flex justify-end gap-1.5">
                            <Button
                              type="button"
                              size="sm"
                              variant="ghost"
                              className="h-7 px-2 text-xs"
                              onClick={() => setEditingEmojiId(null)}
                            >
                              Cancel
                            </Button>
                            <Button
                              type="button"
                              size="sm"
                              className="h-7 px-2.5 text-xs"
                              disabled={emojiBusy || !editEmojiGlyph.trim()}
                              onClick={() => void saveEditEmoji(entry.id)}
                            >
                              Save
                            </Button>
                          </div>
                        </div>
                      ) : (
                        <div className="flex items-center justify-between gap-3">
                          <div className="flex min-w-0 items-center gap-3">
                            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border bg-muted/40 text-xl">
                              {entry.emoji}
                            </span>
                            <div className="min-w-0">
                              <p className="truncate text-sm font-medium">{entry.label || 'Custom store emoji'}</p>
                              <p className="text-[11px] capitalize text-muted-foreground">{entry.category} palette</p>
                            </div>
                          </div>
                          <div className="flex shrink-0 items-center gap-1">
                            <Button
                              type="button"
                              size="icon"
                              variant="ghost"
                              className="h-8 w-8 text-muted-foreground hover:text-foreground"
                              onClick={() => {
                                setEditingEmojiId(entry.id);
                                setEditEmojiGlyph(entry.emoji);
                                setEditEmojiLabel(entry.label);
                                setEditEmojiCategory(entry.category);
                              }}
                              aria-label={`Edit ${entry.emoji}`}
                            >
                              <Edit3 className="h-3.5 w-3.5" />
                            </Button>
                            <Button
                              type="button"
                              size="icon"
                              variant="ghost"
                              className="h-8 w-8 text-muted-foreground hover:text-destructive"
                              onClick={() => onRequestDeleteEmoji(entry)}
                              aria-label={`Delete ${entry.emoji}`}
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </Button>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        ) : (
          <div className="space-y-4">
            <form onSubmit={addReply} className="space-y-2.5 rounded-xl border bg-muted/20 p-3">
              <div>
                <label htmlFor="quick-reply-title" className="mb-1 block text-[11px] font-medium">
                  Chip label
                </label>
                <Input
                  id="quick-reply-title"
                  value={newReplyTitle}
                  onChange={(event) => setNewReplyTitle(event.target.value)}
                  placeholder="e.g. Restock request"
                  maxLength={60}
                  className="h-9 text-xs"
                  required
                />
              </div>
              <div>
                <label htmlFor="quick-reply-body" className="mb-1 block text-[11px] font-medium">
                  Message text inserted into composer
                </label>
                <Textarea
                  id="quick-reply-body"
                  value={newReplyBody}
                  onChange={(event) => setNewReplyBody(event.target.value)}
                  placeholder="e.g. Please bring extra stock for SKU # to the front floor 📦"
                  maxLength={500}
                  rows={2}
                  className="text-xs"
                  required
                />
              </div>
              <div className="flex justify-end">
                <Button type="submit" size="sm" disabled={replyBusy || !newReplyTitle.trim() || !newReplyBody.trim()}>
                  <Plus className="mr-1 h-3.5 w-3.5" /> Add quick response
                </Button>
              </div>
            </form>

            {quickReplies.length === 0 ? (
              <p className="py-4 text-center text-xs text-muted-foreground">
                No quick responses configured. Add templates above so staff can reply in one tap.
              </p>
            ) : (
              <div className="divide-y rounded-xl border">
                {quickReplies.map((entry) => {
                  const isEditing = editingReplyId === entry.id;
                  return (
                    <div key={entry.id} className="p-3">
                      {isEditing ? (
                        <div className="space-y-2">
                          <Input
                            value={editReplyTitle}
                            onChange={(event) => setEditReplyTitle(event.target.value)}
                            maxLength={60}
                            className="h-8 text-xs"
                            placeholder="Chip label"
                            aria-label="Edit chip label"
                          />
                          <Textarea
                            value={editReplyBody}
                            onChange={(event) => setEditReplyBody(event.target.value)}
                            maxLength={500}
                            rows={2}
                            className="text-xs"
                            placeholder="Message text"
                            aria-label="Edit quick response message"
                          />
                          <div className="flex justify-end gap-1.5">
                            <Button
                              type="button"
                              size="sm"
                              variant="ghost"
                              className="h-7 px-2 text-xs"
                              onClick={() => setEditingReplyId(null)}
                            >
                              Cancel
                            </Button>
                            <Button
                              type="button"
                              size="sm"
                              className="h-7 px-2.5 text-xs"
                              disabled={replyBusy || !editReplyTitle.trim() || !editReplyBody.trim()}
                              onClick={() => void saveEditReply(entry.id)}
                            >
                              Save
                            </Button>
                          </div>
                        </div>
                      ) : (
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0 flex-1">
                            <p className="text-xs font-semibold text-foreground">{entry.title}</p>
                            <p className="mt-0.5 whitespace-pre-wrap break-words text-xs text-muted-foreground">
                              {entry.body}
                            </p>
                          </div>
                          <div className="flex shrink-0 items-center gap-1">
                            <Button
                              type="button"
                              size="icon"
                              variant="ghost"
                              className="h-8 w-8 text-muted-foreground hover:text-foreground"
                              onClick={() => {
                                setEditingReplyId(entry.id);
                                setEditReplyTitle(entry.title);
                                setEditReplyBody(entry.body);
                              }}
                              aria-label={`Edit ${entry.title}`}
                            >
                              <Edit3 className="h-3.5 w-3.5" />
                            </Button>
                            <Button
                              type="button"
                              size="icon"
                              variant="ghost"
                              className="h-8 w-8 text-muted-foreground hover:text-destructive"
                              onClick={() => onRequestDeleteQuickReply(entry)}
                              aria-label={`Delete ${entry.title}`}
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </Button>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        <DialogFooter>
          <Button type="button" onClick={() => onOpenChange(false)}>
            Done
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
