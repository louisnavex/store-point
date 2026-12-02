'use client';

import * as React from 'react';
import { ChevronRight, Search, ShieldCheck, X } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';
import { Input } from '@/components/ui/input';

export interface AuditEventItem {
  id: string;
  action: string;
  actorEmail: string | null;
  storeName: string | null;
  entityType: string | null;
  entityId: string | null;
  metadataJson: string;
  createdAt: string;
}

type DomainFilter = 'all' | 'auth' | 'catalog' | 'sales' | 'finance' | 'staff';

function actionLabel(action: string): string {
  return action.replace(/[._]/g, ' ');
}

function actionVariant(action: string): 'success' | 'warning' | 'destructive' | 'muted' | 'secondary' {
  if (
    action.includes('failure') ||
    action.includes('remove') ||
    action.includes('suspend') ||
    action.includes('delete') ||
    action.includes('purge')
  ) {
    return 'destructive';
  }
  if (
    action.includes('success') ||
    action.includes('reactivate') ||
    action.includes('create') ||
    action.includes('assign')
  ) {
    return 'success';
  }
  if (
    action.includes('role_change') ||
    action.includes('update') ||
    action.includes('transfer')
  ) {
    return 'warning';
  }
  return 'secondary';
}

function classifyAction(action: string): Exclude<DomainFilter, 'all'> {
  if (action.startsWith('auth.') || action.includes('login') || action.includes('password')) return 'auth';
  if (action.startsWith('product.') || action.startsWith('inventory.') || action.includes('stock')) return 'catalog';
  if (action.startsWith('sale.') || action.startsWith('refund.') || action.startsWith('storefront.')) return 'sales';
  if (
    action.startsWith('finance.') ||
    action.startsWith('transfer.') ||
    action.startsWith('purchase.') ||
    action.startsWith('supplier.')
  ) {
    return 'finance';
  }
  return 'staff';
}

function parseMetadata(metadataJson: string): Array<[string, string]> {
  if (!metadataJson || metadataJson === '{}') return [];
  try {
    const parsed = JSON.parse(metadataJson) as Record<string, unknown>;
    return Object.entries(parsed).map(([k, v]) => [
      k,
      typeof v === 'object' && v !== null ? JSON.stringify(v) : String(v),
    ]);
  } catch {
    return [['details', metadataJson]];
  }
}

export function AuditLogClient({
  events,
  isRoot,
}: {
  events: AuditEventItem[];
  isRoot: boolean;
}) {
  const [query, setQuery] = React.useState('');
  const [domain, setDomain] = React.useState<DomainFilter>('all');

  const filtered = React.useMemo(() => {
    const q = query.trim().toLowerCase();
    return events.filter((event) => {
      if (domain !== 'all' && classifyAction(event.action) !== domain) return false;
      if (!q) return true;
      return (
        event.action.toLowerCase().includes(q) ||
        actionLabel(event.action).toLowerCase().includes(q) ||
        (event.actorEmail?.toLowerCase().includes(q) ?? false) ||
        (event.storeName?.toLowerCase().includes(q) ?? false) ||
        event.metadataJson.toLowerCase().includes(q)
      );
    });
  }, [events, query, domain]);

  return (
    <Card>
      <CardHeader className="pb-3">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <CardTitle className="text-base tabular-nums">
              {filtered.length} event{filtered.length === 1 ? '' : 's'}
            </CardTitle>
            <CardDescription>
              Immutable record retained for compliance and dispute resolution. Tap any event to inspect details.
            </CardDescription>
          </div>
          <div className="relative w-full lg:w-64">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search user, action, detail…"
              className="h-9 pl-9 pr-8"
              aria-label="Search audit events"
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery('')}
                className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-0.5 text-muted-foreground hover:text-foreground"
                aria-label="Clear audit search"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </div>

        {events.length > 0 && (
          <div className="scroll-thin mt-2 flex items-center gap-1 overflow-x-auto rounded-lg border bg-muted/40 p-1">
            {(
              [
                { id: 'all', label: 'All events' },
                { id: 'auth', label: 'Auth' },
                { id: 'catalog', label: 'Catalog & stock' },
                { id: 'sales', label: 'Sales & shop' },
                { id: 'finance', label: 'Finance & transfers' },
                { id: 'staff', label: 'Staff & store' },
              ] as const
            ).map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setDomain(item.id)}
                className={`inline-flex h-8 shrink-0 items-center whitespace-nowrap rounded-md px-3 text-xs font-medium transition-colors ${
                  domain === item.id
                    ? 'bg-background text-foreground shadow-sm'
                    : 'text-muted-foreground hover:text-foreground'
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>
        )}
      </CardHeader>

      <CardContent className="p-0">
        {filtered.length === 0 ? (
          <div className="p-6">
            <EmptyState
              icon={<ShieldCheck className="h-6 w-6" />}
              title={events.length === 0 ? 'No activity yet' : 'No matching events'}
              description={
                events.length === 0
                  ? 'Security-relevant actions will appear here as they happen.'
                  : 'Try another search query or event category.'
              }
            />
          </div>
        ) : (
          <div className="divide-y">
            {filtered.map((event) => {
              const entries = parseMetadata(event.metadataJson);
              const previewText = entries.map(([k, v]) => `${k}: ${v}`).join(' · ');
              return (
                <details key={event.id} className="group">
                  <summary className="flex cursor-pointer list-none flex-col gap-1.5 px-4 py-3 text-sm transition-colors hover:bg-muted/30 sm:flex-row sm:items-center sm:justify-between [&::-webkit-details-marker]:hidden">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        {entries.length > 0 && (
                          <ChevronRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground transition-transform group-open:rotate-90" />
                        )}
                        <Badge variant={actionVariant(event.action)}>{actionLabel(event.action)}</Badge>
                        <span className="truncate font-medium">{event.actorEmail ?? 'unknown'}</span>
                        {isRoot && event.storeName && (
                          <span className="text-xs text-muted-foreground">· {event.storeName}</span>
                        )}
                      </div>
                      {previewText && (
                        <div className="mt-1 truncate text-xs text-muted-foreground group-open:hidden">
                          {previewText}
                        </div>
                      )}
                    </div>
                    <time className="shrink-0 text-xs tabular-nums text-muted-foreground">
                      {new Date(event.createdAt).toLocaleString()}
                    </time>
                  </summary>

                  {entries.length > 0 && (
                    <div className="border-t bg-muted/20 px-4 py-3 text-xs">
                      <dl className="grid gap-1.5 sm:grid-cols-2 lg:grid-cols-3">
                        {entries.map(([key, value]) => (
                          <div key={key} className="min-w-0">
                            <dt className="font-medium text-muted-foreground">{key}</dt>
                            <dd className="break-words font-mono text-[11px] text-foreground">{value}</dd>
                          </div>
                        ))}
                      </dl>
                    </div>
                  )}
                </details>
              );
            })}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
