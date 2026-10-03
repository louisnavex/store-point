'use client';

import * as React from 'react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import {
  Archive,
  Bell,
  Check,
  CheckCheck,
  ChevronDown,
  ChevronRight,
  Edit3,
  Hash,
  History,
  Megaphone,
  Mic,
  Paperclip,
  Pin,
  PinOff,
  Reply,
  Search,
  Send,
  ShieldCheck,
  SmilePlus,
  UserPlus,
  Trash2,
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
import { cn } from '@/lib/utils';
import type { Channel, DirectConversation, DirectTarget, Message, MessageAudit, MessageRevision, UnreadSummary } from '@/lib/types';
import {
  acknowledgeAnnouncement,
  deleteAttachment,
  deleteMessage,
  editMessage,
  getMessageRevisions,
  markChannelRead,
  sendMessageWithAttachments,
  startDirectConversation,
  togglePin,
  toggleReaction,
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
import { ReactionRain, useReactionRain } from './reaction-rain';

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

/** Quick-reaction palette shown by the hover picker (Slack/Discord style). */
const QUICK_EMOJI = ['👍', '✅', '👀', '❤️', '🎉', '😂', '🔥', '🙏'] as const;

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

export function MessagingWorkspace({
  channels,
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
  audit,
  totalMembers,
}: {
  channels: Channel[];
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
  audit: AuditView[];
  totalMembers: number;
}) {
  const router = useRouter();
  const selectedChannel = selectedDirect?.channel ?? channels.find((channel) => channel.id === selectedChannelId) ?? channels[0];
  const [search, setSearch] = useState(query);
  const [replyTo, setReplyTo] = useState<MessageView | null>(null);
  const [editing, setEditing] = useState<MessageView | null>(null);
  const refreshTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const messageScrollRef = useRef<HTMLDivElement>(null);
  const bottomRef = useRef<HTMLDivElement>(null);
  const prevChannelRef = useRef<string | null>(null);

  function refreshSoon() {
    if (refreshTimer.current) return;
    refreshTimer.current = setTimeout(() => {
      refreshTimer.current = null;
      router.refresh();
    }, 250);
  }

  useEffect(() => {
    return () => {
      if (refreshTimer.current) clearTimeout(refreshTimer.current);
    };
  }, []);

  useEffect(() => {
    void markChannelRead(selectedChannelId).then(() => router.refresh());
  }, [router, selectedChannelId]);

  // Modern chat behaviour: land on the newest message when the conversation
  // changes, and stay pinned to the bottom as replies arrive while the reader
  // is already there. The desktop pane scrolls internally; on mobile the page
  // scrolls, so we fall back to bringing the bottom sentinel into view.
  useEffect(() => {
    const el = messageScrollRef.current;
    const channelChanged = prevChannelRef.current !== selectedChannelId;
    prevChannelRef.current = selectedChannelId;
    if (channelChanged) {
      if (el && el.scrollHeight > el.clientHeight + 4) el.scrollTop = el.scrollHeight;
      else bottomRef.current?.scrollIntoView({ block: 'nearest' });
      return;
    }
    if (el && el.scrollHeight - el.scrollTop - el.clientHeight < 140) {
      el.scrollTop = el.scrollHeight;
    }
  });

  function chooseChannel(channelId: string) {
    const params = new URLSearchParams();
    params.set('channel', channelId);
    if (search.trim()) params.set('q', search.trim());
    router.push(`/messages?${params.toString()}`);
  }

  function chooseDirect(channelId: string) {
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

  async function run(action: Promise<{ ok: boolean; error?: string }>, success?: string) {
    const result = await action;
    if (!result.ok) toast.error(result.error ?? 'Something went wrong.');
    else if (success) toast.success(success);
    router.refresh();
  }

  async function onDelete(message: MessageView) {
    if (!window.confirm('Delete this message? It will be retained in the audit trail.')) return;
    await run(deleteMessage(message.message.id), 'Message deleted');
  }

  const topLevel = useMemo(() => messages.filter(({ message }) => !message.parentId || !messages.some((candidate) => candidate.message.id === message.parentId)), [messages]);
  const replies = useMemo(() => {
    const map = new Map<string, MessageView[]>();
    for (const item of messages) {
      if (!item.message.parentId || !messages.some((candidate) => candidate.message.id === item.message.parentId)) continue;
      const list = map.get(item.message.parentId) ?? [];
      list.push(item);
      map.set(item.message.parentId, list);
    }
    return map;
  }, [messages]);
  const pinned = messages.filter(({ message }) => message.pinned);
  const selectedUnread = unread.channels.find((item) => item.channelId === selectedChannelId)?.unread ?? 0;
  const canInteract = canWrite || (!!selectedDirect && canDirectReply);

  // Modern chat grouping: consecutive messages from the same author within
  // five minutes collapse into a single run under one header, and each new
  // day starts with a divider.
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

  return (
    <div className="grid gap-4 lg:grid-cols-[17rem_minmax(0,1fr)]">
      <Card className="hidden h-fit overflow-hidden lg:sticky lg:top-20 lg:flex lg:flex-col">
        <CardHeader className="border-b bg-muted/20 px-4 py-4">
          <CardTitle className="text-sm">Store channels</CardTitle>
          <CardDescription className="text-xs">Keep updates visible to the whole team.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-1 p-2">
          {channels.map((channel) => {
            const count = unread.channels.find((item) => item.channelId === channel.id)?.unread ?? 0;
            const isSelected = channel.id === selectedChannelId;
            return (
              <button
                type="button"
                key={channel.id}
                onClick={() => chooseChannel(channel.id)}
                className={cn(
                  'group flex w-full items-center gap-3 rounded-md px-3 py-2.5 text-left text-sm transition-colors',
                  isSelected ? 'bg-primary/10 text-primary' : 'text-muted-foreground hover:bg-muted hover:text-foreground',
                )}
              >
                {channel.kind === 'announcement' ? <Megaphone className="h-4 w-4 shrink-0" /> : <Hash className="h-4 w-4 shrink-0" />}
                <span className="min-w-0 flex-1 truncate font-medium">{channel.name}</span>
                {count > 0 && <Badge variant={isSelected ? 'default' : 'secondary'} className="px-1.5">{count}</Badge>}
                <ChevronRight className={cn('h-3.5 w-3.5 opacity-0 transition-opacity group-hover:opacity-60', isSelected && 'opacity-60')} />
              </button>
            );
          })}
          {(canStartDirect || directConversations.length > 0) && (
            <div className="mt-5 border-t pt-4">
              <div className="mb-2 flex items-center justify-between px-2">
                <span className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">Direct messages</span>
                {canStartDirect && <NewDirectDialog targets={directTargets} onStarted={(channelId) => chooseDirect(channelId)} />}
              </div>
              <div className="space-y-1">
                {directConversations.map((conversation) => {
                  const isSelected = selectedDirect?.channel.id === conversation.channel.id;
                  return (
                    <button type="button" key={conversation.channel.id} onClick={() => chooseDirect(conversation.channel.id)} className={cn('group flex w-full items-center gap-2.5 rounded-md px-3 py-2 text-left text-sm transition-colors', isSelected ? 'bg-primary/10 text-primary' : 'text-muted-foreground hover:bg-muted hover:text-foreground')}>
                      <Avatar name={conversation.partnerName} size="sm" />
                      <span className="min-w-0 flex-1 truncate font-medium">{conversation.partnerName}</span>
                      {conversation.unread > 0 && <Badge variant={isSelected ? 'default' : 'secondary'} className="px-1.5">{conversation.unread}</Badge>}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
          <div className="mt-4 rounded-md border border-dashed bg-muted/20 p-3 text-xs leading-relaxed text-muted-foreground">
            <div className="mb-1 flex items-center gap-1.5 font-semibold text-foreground"><ShieldCheck className="h-3.5 w-3.5 text-primary" /> Permission-aware</div>
            Announcements are manager-controlled. Every edit, reaction, pin, and deletion is retained in the store audit trail.
          </div>
        </CardContent>
      </Card>

      <div className="flex min-w-0 flex-col gap-4">
        {/* Mobile: a horizontal strip of chat heads replaces the tall channel
            rail so the conversation gets the full viewport instead of being
            pushed below a screenful of channel names. */}
        <div className="lg:hidden">
          <div className="flex gap-2 overflow-x-auto pb-1 scroll-thin">
            {channels.map((channel) => {
              const count = unread.channels.find((item) => item.channelId === channel.id)?.unread ?? 0;
              const isSelected = channel.id === selectedChannelId;
              return (
                <button
                  key={channel.id}
                  type="button"
                  onClick={() => chooseChannel(channel.id)}
                  title={channel.name}
                  aria-label={channel.name}
                  aria-pressed={isSelected}
                  className={cn(
                    'relative flex h-11 w-11 shrink-0 items-center justify-center rounded-full border transition-colors',
                    isSelected ? 'border-primary bg-primary/10 text-primary' : 'border-border bg-card text-muted-foreground hover:text-foreground',
                  )}
                >
                  {channel.kind === 'announcement' ? <Megaphone className="h-4 w-4" /> : <Hash className="h-4 w-4" />}
                  {count > 0 && <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 text-[9px] font-semibold text-primary-foreground">{count > 9 ? '9+' : count}</span>}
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
                  title={conversation.partnerName}
                  aria-label={conversation.partnerName}
                  aria-pressed={isSelected}
                  className={cn(
                    'relative flex h-11 w-11 shrink-0 items-center justify-center rounded-full border transition-colors',
                    isSelected ? 'border-primary bg-primary/10' : 'border-border bg-card',
                  )}
                >
                  <Avatar name={conversation.partnerName} size="sm" />
                  {conversation.unread > 0 && <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 text-[9px] font-semibold text-primary-foreground">{conversation.unread > 9 ? '9+' : conversation.unread}</span>}
                </button>
              );
            })}
            {canStartDirect && directTargets.length > 0 && (
              <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-dashed">
                <NewDirectDialog targets={directTargets} onStarted={(channelId) => chooseDirect(channelId)} />
              </div>
            )}
          </div>
        </div>

        <Card className="flex flex-col overflow-hidden lg:h-[calc(100dvh-11rem)]">
          <div className="flex shrink-0 flex-col gap-3 border-b bg-gradient-to-r from-primary/[0.08] to-transparent p-4 sm:flex-row sm:items-center sm:justify-between sm:p-5">
            <div className="flex min-w-0 items-center gap-3">
              {selectedDirect ? (
                <Avatar name={selectedDirect.partnerName} size="lg" className="rounded-xl" />
              ) : (
                <div className={cn('flex h-10 w-10 shrink-0 items-center justify-center rounded-xl', selectedChannel.kind === 'announcement' ? 'bg-amber-100 text-amber-700' : 'bg-primary/10 text-primary')}>
                  {selectedChannel.kind === 'announcement' ? <Megaphone className="h-5 w-5" /> : <Hash className="h-5 w-5" />}
                </div>
              )}
              <div className="min-w-0">
                <div className="flex items-center gap-2"><h2 className="truncate text-base font-semibold">{selectedDirect ? selectedDirect.partnerName : selectedChannel.name}</h2>{selectedDirect && <Badge variant="outline">Private</Badge>}{selectedUnread > 0 && <Badge variant="default">{selectedUnread} new</Badge>}</div>
                <p className="truncate text-xs text-muted-foreground">{selectedDirect ? selectedDirect.partnerEmail : selectedChannel.description}</p>
              </div>
            </div>
            <form onSubmit={submitSearch} className="flex w-full gap-2 sm:w-auto">
              <div className="relative min-w-0 flex-1 sm:w-56"><Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" /><Input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search this channel" className="h-9 pl-8" aria-label="Search messages" /></div>
              <Button type="submit" variant="outline" size="sm" className="h-9">Search</Button>
              {query && <Button type="button" variant="ghost" size="sm" className="h-9 px-2" onClick={() => { setSearch(''); router.push(selectedDirect ? `/messages?dm=${selectedChannelId}` : `/messages?channel=${selectedChannelId}`); }} aria-label="Clear search"><X className="h-4 w-4" /></Button>}
            </form>
          </div>

          {pinned.length > 0 && (
            <div className="flex shrink-0 gap-2 overflow-x-auto border-b bg-amber-50/70 px-4 py-2.5 text-xs dark:bg-amber-950/20">
              <Pin className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-700" />
              <div className="flex min-w-0 gap-3">
                {pinned.map(({ message }) => <span key={message.id} className="max-w-[18rem] shrink-0 truncate text-amber-900 dark:text-amber-200">{message.body}</span>)}
              </div>
            </div>
          )}

          <div ref={messageScrollRef} className="min-h-[28rem] flex-1 space-y-5 overflow-y-auto scroll-thin bg-background p-4 sm:p-6 lg:min-h-0">
            {messages.length === 0 ? (
              <div className="flex min-h-[22rem] flex-col items-center justify-center text-center">
                <div className="rounded-2xl bg-primary/10 p-4 text-primary"><Archive className="h-7 w-7" /></div>
                <h3 className="mt-4 font-semibold">{query ? 'No messages found' : `Welcome to ${selectedChannel.name}`}</h3>
                <p className="mt-1 max-w-sm text-sm text-muted-foreground">{query ? 'Try a different search term.' : selectedChannel.kind === 'announcement' ? 'Leadership updates will appear here.' : 'Start the conversation with your store team.'}</p>
              </div>
            ) : messageGroups.map((group, groupIndex) => {
              const first = group.items[0]!;
              const showDivider = groupIndex === 0 || messageGroups[groupIndex - 1]!.date !== group.date;
              return (
                <React.Fragment key={first.message.id}>
                  {showDivider && <DateDivider iso={first.message.createdAt} />}
                  <div className="space-y-0.5">
                    {group.items.map((item, itemIndex) => (
                      <MessageItem
                        key={item.message.id}
                        item={item}
                        grouped={itemIndex > 0}
                        replies={replies.get(item.message.id) ?? []}
                        currentUserId={currentUserId}
                        canWrite={canInteract}
                        canModerate={canModerate}
                        canAudit={canAudit}
                        onReply={() => setReplyTo(item)}
                        onEdit={() => setEditing(item)}
                        onDelete={() => void onDelete(item)}
                        onRefresh={refreshSoon}
                        totalMembers={totalMembers}
                        editing={editing?.message.id === item.message.id ? editing : null}
                        clearEditing={() => setEditing(null)}
                      />
                    ))}
                  </div>
                </React.Fragment>
              );
            })}
            <div ref={bottomRef} aria-hidden="true" />
          </div>

          {(canInteract || (selectedChannel.kind === 'announcement' && canAnnounce)) ? (
            <Composer
              channel={selectedChannel}
              replyTo={replyTo}
              canWrite={canInteract}
              canAnnounce={canAnnounce}
              onCancelReply={() => setReplyTo(null)}
              onSent={() => { setReplyTo(null); router.refresh(); }}
            />
          ) : (
            <div className="border-t bg-muted/20 px-5 py-4 text-sm text-muted-foreground">You have read-only access to this store’s messages.</div>
          )}
        </Card>

        {selectedChannel.kind === 'announcement' && messages.some(({ message }) => message.requiresAck && !messages.find((m) => m.message.id === message.id)?.acknowledged) && (
          <Card className="border-amber-300/70 bg-amber-50/60 dark:bg-amber-950/20">
            <CardContent className="flex items-center justify-between gap-3 p-4 text-sm">
              <div className="flex items-start gap-2"><Bell className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" /><span>Announcements are automatically recorded as seen when they become visible, so important updates cannot be dismissed without an audit timestamp.</span></div>
            </CardContent>
          </Card>
        )}

        {audit.length > 0 && <AuditPreview audit={audit} />}
      </div>
    </div>
  );
}

function Composer({ channel, replyTo, canWrite, canAnnounce, onCancelReply, onSent }: { channel: Channel; replyTo: MessageView | null; canWrite: boolean; canAnnounce: boolean; onCancelReply: () => void; onSent: () => void }) {
  const [body, setBody] = useState('');
  const [items, setItems] = useState<PendingAttachment[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const recorder = useVoiceRecorder();
  const canPost = channel.kind === 'general' || channel.kind === 'direct' ? canWrite : replyTo ? canWrite : canAnnounce;

  // Revoke any object URLs still alive when the composer unmounts.
  const itemsRef = useRef<PendingAttachment[]>([]);
  itemsRef.current = items;
  useEffect(() => () => { itemsRef.current.forEach(revokePendingAttachment); }, []);

  const totalBytes = items.reduce((sum, item) => sum + item.file.size, 0);
  const canSend = canPost && !submitting && !recorder.recording && (body.trim().length > 0 || items.length > 0);

  function addFiles(fileList: FileList | File[]) {
    const accepted: PendingAttachment[] = [];
    let runningTotal = totalBytes;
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
  }

  // Dimensions are read after the chips render so the composer stays responsive
  // on large photos; each image updates its own chip when decoding finishes.
  async function hydrateImageDimensions(candidates: PendingAttachment[]) {
    await Promise.all(candidates.filter((item) => item.kind === 'image').map(async (item) => {
      const size = await readImageDimensions(item.file);
      if (!size) return;
      setItems((prev) => prev.map((existing) => (existing.key === item.key
        ? { ...existing, width: size.width, height: size.height }
        : existing)));
    }));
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

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!canSend) return;
    setSubmitting(true);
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
    onSent();
  }

  return (
    <form onSubmit={submit} className="shrink-0 border-t bg-muted/20 p-3 sm:p-4">
      {replyTo && <div className="mb-2 flex items-center justify-between rounded-md bg-primary/5 px-3 py-2 text-xs text-muted-foreground"><span className="flex min-w-0 items-center gap-1.5"><Reply className="h-3.5 w-3.5 shrink-0 text-primary" /> Replying to <Avatar name={replyTo.authorName} size="xs" /> <strong className="truncate text-foreground">{replyTo.authorName}</strong></span><button type="button" onClick={onCancelReply} className="rounded p-1 hover:bg-muted" aria-label="Cancel reply"><X className="h-3.5 w-3.5" /></button></div>}
      <PendingAttachmentList items={items} onRemove={removeItem} />
      {submitting && items.length > 0 && <UploadProgress count={items.length} totalBytes={totalBytes} />}
      {recorder.recording ? (
        <RecordingIndicator elapsedMs={recorder.elapsedMs} onStop={() => void finishRecording()} onCancel={recorder.cancel} />
      ) : (
        <div className="flex items-end gap-2">
          <input
            ref={fileInputRef}
            type="file"
            multiple
            hidden
            accept="image/*,video/*,audio/*,.pdf,.doc,.docx,.xls,.xlsx,.csv,.txt,.zip,.rar,.7z"
            onChange={(event) => { if (event.target.files) addFiles(event.target.files); event.target.value = ''; }}
          />
          <div className="flex flex-col gap-1.5">
            <Button type="button" variant="ghost" size="icon" className="h-9 w-9" disabled={!canPost || submitting} onClick={() => fileInputRef.current?.click()} aria-label="Attach files"><Paperclip className="h-4 w-4" /></Button>
            <Button type="button" variant="ghost" size="icon" className="h-9 w-9" disabled={!canPost || submitting} onClick={() => void recorder.start()} aria-label="Record voice note"><Mic className="h-4 w-4" /></Button>
          </div>
          <Textarea value={body} onChange={(event) => setBody(event.target.value)} disabled={!canPost || submitting} placeholder={canPost ? (channel.kind === 'announcement' && !replyTo ? 'Write a clear update for the team…' : 'Write a message…') : 'Only managers can start announcements'} className="min-h-[5rem] resize-none bg-background" maxLength={4000} onPaste={(event) => { const pasted = Array.from(event.clipboardData?.files ?? []); if (pasted.length) { event.preventDefault(); addFiles(pasted); } }} />
          <Button type="submit" disabled={!canSend} size="icon" aria-label="Send message"><Send className="h-4 w-4" /></Button>
        </div>
      )}
      {recorder.error && <p className="mt-1 text-[11px] text-destructive">{recorder.error}</p>}
      <div className="mt-1 flex justify-between text-[11px] text-muted-foreground">
        <span>{channel.kind === 'announcement' && !replyTo ? 'Managers only · requires acknowledgment' : channel.kind === 'direct' ? 'Private to this conversation' : 'Photos, voice notes, video, and files · up to 48 MB'}{items.length > 0 ? ` · ${items.length}/${MAX_ATTACHMENTS_PER_MESSAGE} attached` : ''}</span>
        <span>{body.length}/4000</span>
      </div>
    </form>
  );
}

function MessageItem({ item, replies, grouped, currentUserId, canWrite, canModerate, canAudit, onReply, onEdit, onDelete, onRefresh, totalMembers, editing, clearEditing }: { item: MessageView; replies: MessageView[]; grouped: boolean; currentUserId: string; canWrite: boolean; canModerate: boolean; canAudit: boolean; onReply: () => void; onEdit: () => void; onDelete: () => void; onRefresh: () => void; totalMembers: number; editing: MessageView | null; clearEditing: () => void }) {
  const { message } = item;
  const own = message.authorId === currentUserId;
  const canEdit = own && !item.seen;
  const canDelete = own || canModerate;
  // SQLite returns requiresAck as integer 0|1 — coerce before JSX, otherwise
  // `{0 && <span/>}` renders a literal "0" text node (the triple-zero bug).
  const requiresAck = message.requiresAck === 1;
  const articleRef = useRef<HTMLElement>(null);
  const ackStartedRef = useRef(false);
  const [ackPending, setAckPending] = useState(false);
  const [history, setHistory] = useState<MessageRevision[] | null>(null);
  const [historyLoading, setHistoryLoading] = useState(false);
  // Falling-emoji celebration. Reactions queued here play when the message is
  // in the viewport — instantly for live updates, on scroll-in for ones that
  // landed while offscreen — once per browser session. On your own message,
  // historical reactions stay silent; reactions from OTHERS sent to the
  // author play to them on rerender/scroll-in ("play to user it's sent on").
  const { drops, observe, celebrate, markSeen } = useReactionRain({
    getElement: () => articleRef.current,
    getHeight: () => articleRef.current?.offsetHeight ?? 160,
    storageKey: message.id,
    // Play-on-arrival is for the recipient: on your own message, reactions
    // from teammates queue and rain on rerender/scroll-in. Historical
    // reactions on other people's messages stay silent.
    baselineFilter: (_emoji, userId) => own && userId !== currentUserId,
  });
  const [popEmoji, setPopEmoji] = useState<string | null>(null);
  const popTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  useEffect(() => { observe(message.reactions); }, [message.reactions, observe]);
  useEffect(() => () => { if (popTimerRef.current) clearTimeout(popTimerRef.current); }, []);

  function pop(emoji: string) {
    setPopEmoji(emoji);
    if (popTimerRef.current) clearTimeout(popTimerRef.current);
    popTimerRef.current = setTimeout(() => setPopEmoji(null), 450);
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
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting && entry.intersectionRatio >= 0.6)) recordSeen();
    }, { threshold: [0.6] });
    observer.observe(articleRef.current);
    return () => {
      observer.disconnect();
      if (retryTimer) clearTimeout(retryTimer);
    };
  }, [item.acknowledged, message.id, message.requiresAck, onRefresh]);

  async function removeAttachment(attachmentId: string) {
    if (!window.confirm('Remove this attachment? The message and its audit trail stay intact.')) return;
    const result = await deleteAttachment(attachmentId);
    if (!result.ok) toast.error(result.error);
    else onRefresh();
  }

  return (
    <article ref={articleRef} className={cn('group relative flex transition-colors', own ? 'justify-end' : cn('gap-3 rounded-lg px-1.5 -mx-1.5', !message.pinned && 'hover:bg-muted/40'), message.pinned && 'rounded-lg bg-amber-50/50 p-2.5 dark:bg-amber-950/10')}>
      {!own && (grouped ? (
        // Continuation of a message run: keep the avatar column for alignment
        // and surface the timestamp only on hover (Slack/Discord style).
        <div className="flex h-9 w-9 shrink-0 items-start justify-center pt-2">
          <time className="hidden text-[10px] leading-tight text-muted-foreground group-hover:block" dateTime={message.createdAt}>
            {new Date(message.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
          </time>
        </div>
      ) : (
        <Avatar name={item.authorName} size="md" />
      ))}        <div className={cn('relative min-w-0', own ? 'flex max-w-[85%] flex-col rounded-2xl rounded-tr-md border border-primary/25 bg-primary/10 px-3.5 py-2.5 transition-colors hover:bg-primary/[0.16] sm:max-w-[70%]' : cn('flex-1', grouped && 'lg:pr-14'))}>
        {!grouped && <div className={cn('flex flex-wrap items-baseline gap-x-2 gap-y-0.5', own && 'justify-end')}><span className="text-sm font-semibold">{item.authorName}</span><time className="text-[11px] text-muted-foreground" dateTime={message.createdAt}>{new Date(message.createdAt).toLocaleString()}</time>{message.editedAt && <span className="text-[11px] text-muted-foreground">(edited)</span>}{message.pinned ? <Badge variant="warning" className="px-1.5 py-0"><Pin className="mr-1 h-3 w-3" /> pinned</Badge> : null}</div>}
        {editing ? <EditBox messageId={message.id} initial={message.body} onCancel={clearEditing} onSaved={() => { clearEditing(); onRefresh(); }} /> : message.body ? <p className="mt-1 whitespace-pre-wrap break-words text-sm leading-relaxed text-foreground/90">{message.body}</p> : null}
        {!editing && item.attachments.length > 0 && <MessageAttachments attachments={item.attachments} canModerate={own || canModerate} onDelete={removeAttachment} />}
        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          {Object.entries(message.reactions)
            .sort(([, a], [, b]) => b.length - a.length)
            .map(([emoji, users]) => {
              const reacted = users.includes(currentUserId);
              return <button key={emoji} type="button" disabled={!canWrite} title={`${users.length} reaction${users.length === 1 ? '' : 's'}`} onClick={() => { if (!reacted) { markSeen(emoji, currentUserId); celebrate(emoji); pop(emoji); } void toggleReaction(message.id, emoji).then((result) => { if (!result.ok) toast.error(result.error); else onRefresh(); }); }} className={cn('rounded-full border px-2 py-0.5 text-xs transition-colors hover:bg-muted disabled:cursor-not-allowed disabled:opacity-50', reacted && 'border-primary/40 bg-primary/10')}><span className={cn(popEmoji === emoji && 'reaction-chip-pop')}>{emoji}</span><span className="ml-1 text-muted-foreground">{users.length}</span></button>;
            })}
          {canWrite && !pickerOpen && (
            <button type="button" onClick={() => setPickerOpen(true)} aria-label="Add reaction"
              className="rounded-full border border-dashed px-2 py-0.5 text-xs text-muted-foreground opacity-0 transition-opacity hover:bg-muted focus-visible:opacity-100 group-hover:opacity-100 max-lg:opacity-100">
              <SmilePlus className="h-3.5 w-3.5" />
            </button>
          )}
          {pickerOpen && (
            <span className="inline-flex items-center gap-0.5 rounded-full border bg-background px-1 py-0.5 shadow-sm">
              {QUICK_EMOJI.map((emoji) => (
                <button key={emoji} type="button" disabled={!canWrite}
                  onClick={() => {
                    setPickerOpen(false);
                    const reacted = (message.reactions[emoji] ?? []).includes(currentUserId);
                    if (!reacted) { markSeen(emoji, currentUserId); celebrate(emoji); pop(emoji); }
                    void toggleReaction(message.id, emoji).then((result) => { if (!result.ok) toast.error(result.error); else onRefresh(); });
                  }}
                  className="rounded-full px-1.5 py-0.5 text-base transition-transform hover:scale-125 disabled:opacity-50">{emoji}</button>
              ))}
              <button type="button" onClick={() => setPickerOpen(false)} aria-label="Close reaction picker" className="ml-0.5 rounded-full p-1 text-muted-foreground hover:bg-muted"><X className="h-3 w-3" /></button>
            </span>
          )}
          <button type="button" onClick={onReply} disabled={!canWrite} className="ml-1 inline-flex items-center gap-1 rounded px-2 py-1 text-xs text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-50"><Reply className="h-3.5 w-3.5" /> Reply{replies.length > 0 ? ` · ${replies.length}` : ''}</button>
          {canModerate && <button type="button" onClick={() => void togglePin(message.id).then((result) => { if (!result.ok) toast.error(result.error); else onRefresh(); })} className="inline-flex items-center gap-1 rounded px-2 py-1 text-xs text-muted-foreground hover:bg-muted hover:text-foreground">{message.pinned ? <PinOff className="h-3.5 w-3.5" /> : <Pin className="h-3.5 w-3.5" />}{message.pinned ? 'Unpin' : 'Pin'}</button>}
          {canEdit && <button type="button" onClick={onEdit} className="inline-flex items-center gap-1 rounded px-2 py-1 text-xs text-muted-foreground hover:bg-muted hover:text-foreground"><Edit3 className="h-3.5 w-3.5" /> Edit</button>}
          {own && item.seen && <span className="inline-flex items-center gap-1 px-2 py-1 text-xs text-muted-foreground"><ShieldCheck className="h-3.5 w-3.5" /> Seen · edit locked</span>}
          {canDelete && <button type="button" onClick={onDelete} className="inline-flex items-center gap-1 rounded px-2 py-1 text-xs text-muted-foreground hover:bg-destructive/10 hover:text-destructive"><Trash2 className="h-3.5 w-3.5" /> Delete</button>}
          {message.editedAt && (own || canAudit) && <button type="button" onClick={() => void toggleHistory()} className="inline-flex items-center gap-1 rounded px-2 py-1 text-xs text-muted-foreground hover:bg-muted hover:text-foreground"><History className="h-3.5 w-3.5" /> {historyLoading ? 'Loading…' : history ? 'Hide history' : 'History'}</button>}
          {requiresAck && !item.acknowledged && <span className="inline-flex items-center gap-1 px-2 py-1 text-xs text-amber-700"><Bell className="h-3.5 w-3.5" /> {ackPending ? 'Recording seen…' : 'Seen when visible'}</span>}
          {requiresAck && item.acknowledged && <span className="inline-flex items-center gap-1 px-2 py-1 text-xs text-success"><Check className="h-3.5 w-3.5" /> Seen and recorded</span>}
          {requiresAck && item.acknowledgmentCount !== undefined && totalMembers > 0 && <span className="inline-flex items-center gap-1 rounded-full border border-border/70 px-2 py-1 text-xs tabular-nums text-muted-foreground" title="Announcement visibility acknowledgments"><CheckCheck className="h-3.5 w-3.5" aria-hidden="true" /> Seen by {item.acknowledgmentCount} of {totalMembers}</span>}
        </div>
        {history && <div className="mt-3 rounded-md border bg-muted/20 p-3 text-xs"><div className="mb-2 font-semibold text-foreground">Immutable edit history</div><div className="space-y-2">{history.map((revision) => <div key={revision.id} className="border-l-2 border-primary/20 pl-2"><div className="text-[10px] text-muted-foreground">Version {revision.version} · {new Date(revision.createdAt).toLocaleString()}</div><p className="mt-0.5 whitespace-pre-wrap break-words">{revision.body}</p></div>)}</div></div>}
        {replies.length > 0 && <div className={cn('mt-3 space-y-3 border-l-2 border-primary/15 pl-3', own && 'border-l-0 border-r-2 pr-3 pl-0')}>{replies.map((reply) => <ReplyItem key={reply.message.id} item={reply} currentUserId={currentUserId} canWrite={canWrite} canModerate={canModerate} onRefresh={onRefresh} />)}</div>}
        {drops.length > 0 && <ReactionRain drops={drops} />}
      </div>
      {own && (grouped ? (
        <div className="ml-3 hidden h-9 w-9 shrink-0 sm:block" />
      ) : (
        <Avatar name={item.authorName} size="md" className="ml-3 hidden shrink-0 sm:inline-flex" />
      ))}
    </article>
  );
}

function ReplyItem({ item, currentUserId, canWrite, canModerate, onRefresh }: { item: MessageView; currentUserId: string; canWrite: boolean; canModerate: boolean; onRefresh: () => void }) {
  const own = item.message.authorId === currentUserId;
  const canEdit = own && !item.seen;
  const canDelete = own || canModerate;
  const [editing, setEditing] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  // Same viewport-gated playback as top-level messages: reactions from others
  // play when the reply scrolls into view, once per session.
  const { drops, observe, celebrate, markSeen } = useReactionRain({
    getElement: () => rootRef.current,
    getHeight: () => rootRef.current?.offsetHeight ?? 90,
    storageKey: item.message.id,
    baselineFilter: (_emoji, userId) => own && userId !== currentUserId,
  });
  const [popEmoji, setPopEmoji] = useState<string | null>(null);
  const popTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  useEffect(() => { observe(item.message.reactions); }, [item.message.reactions, observe]);
  useEffect(() => () => { if (popTimerRef.current) clearTimeout(popTimerRef.current); }, []);

  function pop(emoji: string) {
    setPopEmoji(emoji);
    if (popTimerRef.current) clearTimeout(popTimerRef.current);
    popTimerRef.current = setTimeout(() => setPopEmoji(null), 450);
  }
  async function removeAttachment(attachmentId: string) {
    if (!window.confirm('Remove this attachment?')) return;
    const result = await deleteAttachment(attachmentId);
    if (!result.ok) toast.error(result.error);
    else onRefresh();
  }
  return <div ref={rootRef} className={cn('flex gap-2.5', own && 'justify-end')}>{!own && <Avatar name={item.authorName} size="sm" />}<div className={cn('relative min-w-0', own && 'max-w-[85%] rounded-2xl rounded-tr-md border border-primary/25 bg-primary/10 px-3 py-1.5')}><div className={cn('flex flex-wrap items-baseline gap-2', own && 'justify-end')}><span className="text-xs font-semibold">{item.authorName}</span><time className="text-[10px] text-muted-foreground">{new Date(item.message.createdAt).toLocaleString()}</time>{item.message.editedAt && <span className="text-[10px] text-muted-foreground">(edited)</span>}</div>{editing ? <EditBox messageId={item.message.id} initial={item.message.body} onCancel={() => setEditing(false)} onSaved={() => { setEditing(false); onRefresh(); }} /> : item.message.body ? <p className="whitespace-pre-wrap break-words text-sm text-foreground/85">{item.message.body}</p> : null}{item.attachments.length > 0 && <MessageAttachments attachments={item.attachments} canModerate={own || canModerate} onDelete={removeAttachment} />}<div className="mt-1 flex flex-wrap items-center gap-1">{Object.entries(item.message.reactions).sort(([, a], [, b]) => b.length - a.length).map(([emoji, users]) => { const reacted = users.includes(currentUserId); return <button key={emoji} type="button" disabled={!canWrite} title={`${users.length} reaction${users.length === 1 ? '' : 's'}`} onClick={() => { if (!reacted) { markSeen(emoji, currentUserId); celebrate(emoji); pop(emoji); } void toggleReaction(item.message.id, emoji).then(onRefresh); }} className={cn('rounded-full border px-1.5 py-0.5 text-xs hover:bg-muted disabled:opacity-50', reacted && 'border-primary/40 bg-primary/10')}><span className={cn(popEmoji === emoji && 'reaction-chip-pop')}>{emoji}</span><span className="ml-1 text-muted-foreground">{users.length}</span></button>; })}{canWrite && !pickerOpen && <button type="button" onClick={() => setPickerOpen(true)} aria-label="Add reaction" className="rounded-full border border-dashed px-1.5 py-0.5 text-xs text-muted-foreground opacity-0 transition-opacity hover:bg-muted focus-visible:opacity-100 group-hover:opacity-100 max-lg:opacity-100"><SmilePlus className="h-3.5 w-3.5" /></button>}{pickerOpen && <span className="inline-flex items-center gap-0.5 rounded-full border bg-background px-1 py-0.5 shadow-sm">{QUICK_EMOJI.map((emoji) => <button key={emoji} type="button" disabled={!canWrite} onClick={() => { setPickerOpen(false); const reacted = (item.message.reactions[emoji] ?? []).includes(currentUserId); if (!reacted) { markSeen(emoji, currentUserId); celebrate(emoji); pop(emoji); } void toggleReaction(item.message.id, emoji).then(onRefresh); }} className="rounded-full px-1 py-0.5 text-sm transition-transform hover:scale-125 disabled:opacity-50">{emoji}</button>)}<button type="button" onClick={() => setPickerOpen(false)} aria-label="Close reaction picker" className="ml-0.5 rounded-full p-1 text-muted-foreground hover:bg-muted"><X className="h-3 w-3" /></button></span>}{canEdit && <button type="button" onClick={() => setEditing(true)} className="rounded p-1 text-muted-foreground hover:text-foreground"><Edit3 className="h-3 w-3" /></button>}{item.seen && own && <span className="text-[10px] text-muted-foreground">seen · locked</span>}{canDelete && <button type="button" onClick={() => void deleteMessage(item.message.id).then((result) => { if (!result.ok) toast.error(result.error); else onRefresh(); })} className="rounded p-1 text-muted-foreground hover:text-destructive"><Trash2 className="h-3 w-3" /></button>}</div>{drops.length > 0 && <ReactionRain drops={drops} />}</div></div>;
}

function EditBox({ messageId, initial, onCancel, onSaved }: { messageId: string; initial: string; onCancel: () => void; onSaved: () => void }) {
  const [body, setBody] = useState(initial);
  const [saving, setSaving] = useState(false);
  async function save() {
    setSaving(true);
    const result = await editMessage(messageId, body);
    setSaving(false);
    if (!result.ok) toast.error(result.error); else onSaved();
  }
  return <div className="mt-2 flex gap-2"><Textarea value={body} onChange={(event) => setBody(event.target.value)} className="min-h-[4rem]" maxLength={4000} /><div className="flex flex-col gap-1"><Button type="button" size="sm" disabled={saving} onClick={save}>Save</Button><Button type="button" size="sm" variant="ghost" onClick={onCancel}>Cancel</Button></div></div>;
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
          className="rounded p-1 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          aria-label="Start a direct message"
        >
          <UserPlus className="h-4 w-4" />
        </button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>New direct message</DialogTitle>
          <DialogDescription>Choose a teammate to start a private conversation.</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="space-y-3">
          <label className="sr-only" htmlFor="direct-target">Employee</label>
          <select
            id="direct-target"
            value={targetId}
            onChange={(event) => setTargetId(event.target.value)}
            className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm focus:outline-none focus:ring-2 focus:ring-ring"
          >
            {targets.map((target) => (
              <option key={target.id} value={target.id}>
                {target.name} · {target.email}
              </option>
            ))}
          </select>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => setOpen(false)}>Cancel</Button>
            <Button type="submit" disabled={submitting}>{submitting ? 'Opening…' : 'Open chat'}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function AuditPreview({ audit }: { audit: AuditView[] }) {
  const [open, setOpen] = useState(false);
  return (
    <Card>
      <CardHeader className="flex-row items-center justify-between space-y-0">
        <div>
          <CardTitle className="flex items-center gap-2 text-sm">
            <ShieldCheck className="h-4 w-4 text-primary" /> Recent messaging audit
          </CardTitle>
          <CardDescription>Administrator-only history. Message bodies are never duplicated here.</CardDescription>
        </div>
        <div className="flex items-center gap-2">
          <Badge variant="outline">{audit.length} events</Badge>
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
        <CardContent className="pt-0">
          <div className="divide-y rounded-md border">
            {audit.map((entry) => (
              <div key={entry.id} className="flex items-center justify-between gap-3 px-3 py-2 text-xs">
                <span><strong>{entry.actorName}</strong> {entry.action.replace(/[._]/g, ' ')} {entry.messageId ? 'a message' : 'messaging data'}</span>
                <time className="shrink-0 text-muted-foreground">{new Date(entry.createdAt).toLocaleString()}</time>
              </div>
            ))}
          </div>
        </CardContent>
      )}
    </Card>
  );
}
