'use client';

import * as React from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { Mail, MessageSquare, Phone, CheckCircle2, Clock, Check } from 'lucide-react';
import type { StorefrontContact } from '@/lib/types';
import { updateContactStatusAction } from './actions';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';

export function InquiriesPanel({
  storeId,
  contacts,
}: {
  storeId: string;
  contacts: StorefrontContact[];
}) {
  const router = useRouter();
  const [filter, setFilter] = React.useState<'all' | 'unread' | 'read' | 'replied'>('all');
  const [busyId, setBusyId] = React.useState<string | null>(null);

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
                filter === s ? 'bg-background shadow-sm text-foreground' : 'text-muted-foreground hover:text-foreground'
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
            const isBusy = busyId === contact.id;
            return (
              <Card key={contact.id} className={isUnread ? 'border-primary/50 bg-primary/[0.02]' : ''}>
                <CardContent className="p-5">
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                    <div>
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
                          className="capitalize text-[10px]"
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
                      <p className="mt-2 whitespace-pre-wrap text-sm leading-relaxed text-muted-foreground rounded-lg bg-muted/40 p-3 border">
                        {contact.message}
                      </p>
                    </div>

                    <div className="flex shrink-0 items-center gap-2 pt-2 sm:pt-0">
                      {contact.status !== 'replied' && (
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={isBusy}
                          onClick={() => setStatus(contact.id, 'replied')}
                        >
                          <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" /> Mark Replied
                        </Button>
                      )}
                      {contact.status !== 'read' && contact.status !== 'replied' && (
                        <Button
                          size="sm"
                          variant="ghost"
                          disabled={isBusy}
                          onClick={() => setStatus(contact.id, 'read')}
                        >
                          Mark Read
                        </Button>
                      )}
                      {contact.status !== 'unread' && (
                        <Button
                          size="sm"
                          variant="ghost"
                          disabled={isBusy}
                          onClick={() => setStatus(contact.id, 'unread')}
                        >
                          Mark Unread
                        </Button>
                      )}
                    </div>
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}
