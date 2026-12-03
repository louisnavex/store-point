'use client';

import * as React from 'react';
import { useRouter } from 'next/navigation';
import { ChevronRight, Download, Filter, RotateCcw, Search, ShieldCheck, X } from 'lucide-react';
import type { AuditDomainFilter } from './page';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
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

type DomainFilter = AuditDomainFilter;

function actionLabel(action: string): string {
  return action.replace(/[._]/g, ' ');
}

function actionVariant(action: string): 'success' | 'warning' | 'destructive' | 'muted' | 'secondary' {
  if (
    action.includes('failure') ||
    action.includes('remove') ||
    action.includes('suspend') ||
    action.includes('delete') ||
    action.includes('purge') ||
    action.includes('cancel')
  ) {
    return 'destructive';
  }
  if (
    action.includes('success') ||
    action.includes('reactivate') ||
    action.includes('create') ||
    action.includes('assign') ||
    action.includes('receive') ||
    action.includes('paid') ||
    action.includes('open')
  ) {
    return 'success';
  }
  if (
    action.includes('role_change') ||
    action.includes('update') ||
    action.includes('transfer') ||
    action.includes('stocktake') ||
    action.includes('bulk') ||
    action.includes('close')
  ) {
    return 'warning';
  }
  return 'secondary';
}

function classifyAction(action: string): Exclude<DomainFilter, 'all'> {
  if (action.startsWith('auth.') || action.includes('login') || action.includes('password')) return 'auth';
  if (action.startsWith('product.') || action.startsWith('inventory.') || action.includes('stock')) return 'catalog';
  if (
    action.startsWith('sale.') ||
    action.startsWith('refund.') ||
    action.startsWith('storefront.') ||
    action.startsWith('pos.')
  ) {
    return 'sales';
  }
  if (
    action.startsWith('finance.') ||
    action.startsWith('transfer.') ||
    action.startsWith('purchase.') ||
    action.startsWith('supplier.') ||
    action.startsWith('procurement.')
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
  selectedStoreFilter = 'all',
  initialDomain = 'all',
  initialActor = '',
  initialFrom = '',
  initialTo = '',
  initialQuery = '',
}: {
  events: AuditEventItem[];
  isRoot: boolean;
  selectedStoreFilter?: string;
  initialDomain?: DomainFilter;
  initialActor?: string;
  initialFrom?: string;
  initialTo?: string;
  initialQuery?: string;
}) {
  const router = useRouter();
  const [query, setQuery] = React.useState(initialQuery);
  const [domain, setDomain] = React.useState<DomainFilter>(initialDomain);
  const [actor, setActor] = React.useState(initialActor);
  const [from, setFrom] = React.useState(initialFrom);
  const [to, setTo] = React.useState(initialTo);

  React.useEffect(() => {
    setQuery(initialQuery);
    setDomain(initialDomain);
    setActor(initialActor);
    setFrom(initialFrom);
    setTo(initialTo);
  }, [initialQuery, initialDomain, initialActor, initialFrom, initialTo]);

  function buildParams(nextDomain: DomainFilter = domain): URLSearchParams {
    const params = new URLSearchParams();
    if (isRoot && selectedStoreFilter && selectedStoreFilter !== 'all') {
      params.set('store', selectedStoreFilter);
    }
    if (nextDomain !== 'all') params.set('domain', nextDomain);
    if (actor.trim()) params.set('actor', actor.trim());
    if (from) params.set('from', from);
    if (to) params.set('to', to);
    if (query.trim()) params.set('q', query.trim());
    return params;
  }

  function applyServerFilters(e: React.FormEvent) {
    e.preventDefault();
    const qs = buildParams().toString();
    router.push(qs ? `/settings/audit?${qs}` : '/settings/audit');
  }

  function resetAllFilters() {
    setQuery('');
    setDomain('all');
    setActor('');
    setFrom('');
    setTo('');
    const params = new URLSearchParams();
    if (isRoot && selectedStoreFilter && selectedStoreFilter !== 'all') {
      params.set('store', selectedStoreFilter);
    }
    const qs = params.toString();
    router.push(qs ? `/settings/audit?${qs}` : '/settings/audit');
  }

  function changeDomain(next: DomainFilter) {
    setDomain(next);
    const qs = buildParams(next).toString();
    router.push(qs ? `/settings/audit?${qs}` : '/settings/audit');
  }

  const exportUrl = React.useMemo(() => {
    const qs = buildParams().toString();
    return qs ? `/api/audit/export?${qs}` : '/api/audit/export';
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isRoot, selectedStoreFilter, domain, actor, from, to, query]);

  // Client-side instant filtering while user types before hitting Apply.
  const filtered = React.useMemo(() => {
    const q = query.trim().toLowerCase();
    const act = actor.trim().toLowerCase();
    return events.filter((event) => {
      if (domain !== 'all' && classifyAction(event.action) !== domain) return false;
      if (act && !(event.actorEmail?.toLowerCase().includes(act) ?? false)) return false;
      if (!q) return true;
      return (
        event.action.toLowerCase().includes(q) ||
        actionLabel(event.action).toLowerCase().includes(q) ||
        (event.actorEmail?.toLowerCase().includes(q) ?? false) ||
        (event.storeName?.toLowerCase().includes(q) ?? false) ||
        (event.entityType?.toLowerCase().includes(q) ?? false) ||
        (event.entityId?.toLowerCase().includes(q) ?? false) ||
        event.metadataJson.toLowerCase().includes(q)
      );
    });
  }, [events, query, domain, actor]);

  const hasActiveFilters =
    domain !== 'all' || actor.trim() !== '' || from !== '' || to !== '' || query.trim() !== '';

  return (
    <Card>
      <CardHeader className="space-y-3 pb-3">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <CardTitle className="text-base tabular-nums">
              {filtered.length} event{filtered.length === 1 ? '' : 's'}
            </CardTitle>
            <CardDescription>
              Immutable compliance feed. Filter by actor, date window, category, or export up to 500 matching events to CSV.
            </CardDescription>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button asChild variant="outline" size="sm" className="h-9 shrink-0">
              <a href={exportUrl}>
                <Download className="h-4 w-4" /> Export CSV
              </a>
            </Button>
          </div>
        </div>

        <form onSubmit={applyServerFilters} className="grid gap-2 sm:grid-cols-2 lg:grid-cols-[1fr_1fr_auto_auto_auto]">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search action, entity, detail…"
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

          <Input
            value={actor}
            onChange={(e) => setActor(e.target.value)}
            placeholder="Filter by actor email…"
            className="h-9"
            aria-label="Filter by actor email"
          />

          <Input
            type="date"
            value={from}
            onChange={(e) => setFrom(e.target.value)}
            aria-label="From date"
            className="h-9 text-xs"
          />

          <Input
            type="date"
            value={to}
            onChange={(e) => setTo(e.target.value)}
            aria-label="To date"
            className="h-9 text-xs"
          />

          <div className="flex items-center gap-1.5">
            <Button type="submit" size="sm" variant="secondary" className="h-9 shrink-0">
              <Filter className="h-3.5 w-3.5" /> Filter
            </Button>
            {hasActiveFilters && (
              <Button type="button" size="sm" variant="ghost" onClick={resetAllFilters} className="h-9 shrink-0">
                <RotateCcw className="h-3.5 w-3.5" /> Reset
              </Button>
            )}
          </div>
        </form>

        <div className="scroll-thin flex items-center gap-1 overflow-x-auto rounded-lg border bg-muted/40 p-1">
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
              onClick={() => changeDomain(item.id)}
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
      </CardHeader>

      <CardContent className="p-0">
        {filtered.length === 0 ? (
          <div className="p-6">
            <EmptyState
              icon={<ShieldCheck className="h-6 w-6" />}
              title={events.length === 0 ? 'No matching activity' : 'No matching events'}
              description={
                hasActiveFilters
                  ? 'Try broadening your date range, actor filter, or search query.'
                  : 'Security-relevant actions will appear here as they happen.'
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
