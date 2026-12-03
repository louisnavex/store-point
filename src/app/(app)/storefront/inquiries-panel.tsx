'use client';

import * as React from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { CheckCircle2, Copy, ExternalLink, Mail, MessageSquare, Phone, Reply, Trash2 } from 'lucide-react';
import type { StorefrontContact } from '@/lib/types';
import { deleteContactAction, replyToContactAction, updateContactStatusAction } from './actions';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';

export function InquiriesPanel({
  storeId,
  contacts,
  canManage = true,
  canDelete = false,
  canShareToChat = false,
}: {
  storeId: string;
  contacts: StorefrontContact[];
  canManage?: boolean;
  canDelete?: boolean;
  canShareToChat?: boolean;
}) {
  const router = useRouter();
  const [filter, setFilter] = React.useState<'all' | 'unread' | 'read' | 'replied'>('all');
  const [busyId, setBusyId] = React.useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = React.useState<StorefrontContact | null>(null);
  const [deleting, setDeleting] = React.useState(false);

  const [replyTarget, setReplyTarget] = React.useState<StorefrontContact | null>(null);
  const [replyNote, setReplyNote] = React.useState('');
  const [shareToGeneral, setShareToGeneral] = React.useState(false);
  const [replyBusy, setReplyBusy] = React.useState(false);

  const filtered = contacts.filter((c) => (filter === 'all' ? true : c.status === filter));
  const unreadCount = contacts.filter((c) => c.status === 'unread').length;

  async function setStatus(contactId: string, status: 'unread' | 'read' | 'replied') {
    setBusyId(contactId);
    const res = await updateContactStatusAction(storeId, contactId, status);
    setBusyId(null);
    if ('error' in res) {
      toast.error(res.error);
      return;
    }
    toast.success('Inquiry status updated');
    router.refresh();
  }

  async function confirmDelete() {
    if (!deleteTarget) return;
    setDeleting(true);
    const res = await deleteContactAction(storeId, deleteTarget.id);
    setDeleting(false);
    if ('error' in res) {
      toast.error(res.error);
      return;
    }
    toast.success('Customer inquiry deleted');
    setDeleteTarget(null);
    router.refresh();
  }

  function openReplyModal(contact: StorefrontContact) {
    setReplyTarget(contact);
    setReplyNote(contact.replyNote ?? '');
    setShareToGeneral(false);
  }

  async function submitReply(e: React.FormEvent) {
    e.preventDefault();
    if (!replyTarget || replyBusy) return;
    setReplyBusy(true);
    const res = await replyToContactAction(storeId, {
      contactId: replyTarget.id,
      replyNote,
      shareToGeneral: canShareToChat && shareToGeneral,
    });
    setReplyBusy(false);
    if ('error' in res) {
      toast.error(res.error);
      return;
    }
    toast.success(
      canShareToChat && shareToGeneral
        ? 'Reply saved and posted to #general'
        : 'Reply saved & inquiry marked replied',
    );
    setReplyTarget(null);
    setReplyNote('');
    router.refresh();
  }

  async function copyReplyDraft() {
    if (!replyTarget) return;
    const text = replyNote.trim() || `Hi ${replyTarget.customerName},`;
    try {
      await navigator.clipboard.writeText(text);
      toast.success('Reply text copied to clipboard');
    } catch {
      toast.error('Clipboard access unavailable');
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <h3 className="text-base font-semibold">Customer Inquiries</h3>
          {unreadCount > 0 && (
            <span className="rounded-full bg-primary/10 px-2.5 py-0.5 text-xs font-semibold text-primary">
              {unreadCount} unread
            </span>
          )}
        </div>
        <div className="flex items-center gap-1 rounded-lg border bg-muted/50 p-1 text-xs">
          {(['all', 'unread', 'read', 'replied'] as const).map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => setFilter(s)}
              className={`rounded-md px-3 py-1 font-medium capitalize transition ${
                filter === s ? 'bg-background text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              {s}
            </button>
          ))}
        </div>
      </div>

      {filtered.length === 0 ? (
        <Card>
          <CardContent className="flex flex-col items-center justify-center py-12 text-center">
            <MessageSquare className="h-10 w-10 text-muted-foreground/60" />
            <h4 className="mt-3 text-base font-medium">No inquiries found</h4>
            <p className="mt-1 text-xs text-muted-foreground">
              {filter === 'all'
                ? 'Customer messages sent from your storefront contact form will appear here.'
                : `No ${filter} inquiries at this time.`}
            </p>
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-3">
          {filtered.map((contact) => {
            const isUnread = contact.status === 'unread';
            const isBusy = busyId === contact.id || (deleting && deleteTarget?.id === contact.id);
            return (
              <Card key={contact.id} className={isUnread ? 'border-primary/50 bg-primary/[0.02]' : ''}>
                <CardContent className="p-5">
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-semibold text-foreground">{contact.customerName}</span>
                        <Badge
                          variant={
                            contact.status === 'unread'
                              ? 'default'
                              : contact.status === 'replied'
                                ? 'success'
                                : 'secondary'
                          }
                          className="text-[10px] capitalize"
                        >
                          {contact.status}
                        </Badge>
                        <span className="text-xs text-muted-foreground">
                          {new Date(contact.createdAt).toLocaleString()}
                        </span>
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
                        <a href={`mailto:${contact.customerEmail}`} className="inline-flex items-center gap-1 hover:text-primary">
                          <Mail className="h-3.5 w-3.5" /> {contact.customerEmail}
                        </a>
                        {contact.customerPhone && (
                          <a href={`tel:${contact.customerPhone}`} className="inline-flex items-center gap-1 hover:text-primary">
                            <Phone className="h-3.5 w-3.5" /> {contact.customerPhone}
                          </a>
                        )}
                      </div>
                      {contact.subject && (
                        <p className="mt-2 text-sm font-medium text-foreground">
                          Subject: {contact.subject}
                        </p>
                      )}
                      <p className="mt-2 whitespace-pre-wrap rounded-lg border bg-muted/40 p-3 text-sm leading-relaxed text-muted-foreground">
                        {contact.message}
                      </p>

                      {contact.replyNote && (
                        <div className="mt-2.5 rounded-lg border border-emerald-500/30 bg-emerald-500/5 p-3 text-sm">
                          <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-medium text-emerald-700 dark:text-emerald-400">
                            <span>Staff response recorded</span>
                            {contact.repliedAt && (
                              <span className="tabular-nums text-muted-foreground">
                                {new Date(contact.repliedAt).toLocaleString()}
                              </span>
                            )}
                          </div>
                          <p className="mt-1 whitespace-pre-wrap text-foreground">{contact.replyNote}</p>
                        </div>
                      )}
                    </div>

                    {(canManage || canDelete) && (
                      <div className="flex shrink-0 flex-wrap items-center gap-2 pt-2 sm:pt-0">
                        {canManage && (
                          <Button
                            size="sm"
                            variant={contact.status === 'replied' ? 'outline' : 'default'}
                            disabled={isBusy}
                            onClick={() => openReplyModal(contact)}
                          >
                            <Reply className="h-3.5 w-3.5" />
                            {contact.replyNote ? 'Edit reply' : 'Reply'}
                          </Button>
                        )}
                        {canManage && contact.status !== 'replied' && (
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={isBusy}
                            onClick={() => setStatus(contact.id, 'replied')}
                          >
                            <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" /> Mark Replied
                          </Button>
                        )}
                        {canManage && contact.status !== 'read' && contact.status !== 'replied' && (
                          <Button
                            size="sm"
                            variant="ghost"
                            disabled={isBusy}
                            onClick={() => setStatus(contact.id, 'read')}
                          >
                            Mark Read
                          </Button>
                        )}
                        {canManage && contact.status !== 'unread' && (
                          <Button
                            size="sm"
                            variant="ghost"
                            disabled={isBusy}
                            onClick={() => setStatus(contact.id, 'unread')}
                          >
                            Mark Unread
                          </Button>
                        )}
                        {canDelete && (
                          <Button
                            size="sm"
                            variant="ghost"
                            disabled={isBusy}
                            onClick={() => setDeleteTarget(contact)}
                            className="text-muted-foreground hover:text-destructive"
                            aria-label={`Delete inquiry from ${contact.customerName}`}
                            title="Delete inquiry"
                          >
                            <Trash2 className="h-4 w-4" />
                            <span className="sm:hidden">Delete</span>
                          </Button>
                        )}
                      </div>
                    )}
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}

      <Dialog open={Boolean(replyTarget)} onOpenChange={(open) => { if (!open) setReplyTarget(null); }}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>
              Reply to {replyTarget?.customerName ?? 'customer'}
            </DialogTitle>
            <DialogDescription>
              Log your response for team visibility and optionally launch your mail client or post a handoff in #general.
            </DialogDescription>
          </DialogHeader>

          {replyTarget && (
            <form onSubmit={submitReply} className="space-y-4">
              <div className="rounded-lg border bg-muted/30 p-3 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2 font-medium">
                  <span>{replyTarget.customerEmail}</span>
                  {replyTarget.subject && <span className="text-muted-foreground">{replyTarget.subject}</span>}
                </div>
                <p className="mt-1.5 line-clamp-3 whitespace-pre-wrap text-muted-foreground">
                  {replyTarget.message}
                </p>
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <Label htmlFor="inquiry-reply-note">Response / follow-up note</Label>
                  <div className="flex items-center gap-1.5">
                    <Button type="button" size="sm" variant="ghost" onClick={copyReplyDraft} className="h-7 px-2 text-xs">
                      <Copy className="h-3 w-3" /> Copy
                    </Button>
                    <Button asChild size="sm" variant="ghost" className="h-7 px-2 text-xs">
                      <a
                        href={`mailto:${encodeURIComponent(replyTarget.customerEmail)}?subject=${encodeURIComponent(
                          replyTarget.subject ? `Re: ${replyTarget.subject}` : 'Your inquiry',
                        )}&body=${encodeURIComponent(replyNote)}`}
                      >
                        <ExternalLink className="h-3 w-3" /> Email app
                      </a>
                    </Button>
                  </div>
                </div>
                <Textarea
                  id="inquiry-reply-note"
                  rows={4}
                  required
                  value={replyNote}
                  onChange={(e) => setReplyNote(e.target.value)}
                  placeholder="Write the response sent to the customer or next follow-up steps..."
                />
              </div>

              {canShareToChat && (
                <label className="flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-2.5 text-sm hover:bg-muted/30">
                  <input
                    type="checkbox"
                    checked={shareToGeneral}
                    onChange={(e) => setShareToGeneral(e.target.checked)}
                    className="h-4 w-4 rounded border-input"
                  />
                  <span>Share reply summary to #general team chat</span>
                </label>
              )}

              <DialogFooter>
                <Button type="button" variant="outline" onClick={() => setReplyTarget(null)}>
                  Cancel
                </Button>
                <Button type="submit" disabled={replyBusy || !replyNote.trim()}>
                  {replyBusy ? 'Saving…' : 'Save & mark replied'}
                </Button>
              </DialogFooter>
            </form>
          )}
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onOpenChange={(open) => {
          if (!open) setDeleteTarget(null);
        }}
        title={deleteTarget ? `Delete inquiry from ${deleteTarget.customerName}?` : 'Delete inquiry?'}
        description="This removes the inquiry from the inbox while preserving the deletion record in your store audit trail."
        confirmLabel="Delete inquiry"
        variant="destructive"
        busy={deleting}
        onConfirm={confirmDelete}
      />
    </div>
  );
}
