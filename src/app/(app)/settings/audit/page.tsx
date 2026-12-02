import Link from 'next/link';
import { redirect } from 'next/navigation';
import { isRootUser, requireActiveStore, can } from '@/lib/auth/guards';
import { Permission } from '@/lib/rbac';
import { auditRepo } from '@/lib/db/repositories/audit.repo';
import { storesRepo } from '@/lib/db/repositories/stores.repo';
import { PageHeader } from '@/components/ui/page-header';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { EmptyState } from '@/components/ui/empty-state';
import { ShieldCheck } from 'lucide-react';

function actionLabel(action: string): string {
  return action.replace(/[._]/g, ' ');
}

function actionVariant(action: string): 'success' | 'warning' | 'destructive' | 'muted' | 'secondary' {
  if (action.includes('failure') || action.includes('remove') || action.includes('suspend') || action.includes('delete') || action.includes('purge')) return 'destructive';
  if (action.includes('success') || action.includes('reactivate') || action.includes('create') || action.includes('assign')) return 'success';
  if (action.includes('role_change') || action.includes('update') || action.includes('transfer')) return 'warning';
  return 'secondary';
}

export default async function AuditPage({
  searchParams,
}: {
  searchParams: Promise<{ store?: string }>;
}) {
  const { storeId, roles, session } = await requireActiveStore();
  if (!can(roles, Permission.AuditRead)) redirect('/dashboard');

  const isRoot = await isRootUser(session);
  const sp = await searchParams;
  const stores = isRoot ? storesRepo.list() : [];
  const storeNameById = new Map(stores.map((s) => [s.id, s.name]));

  const selectedStoreFilter =
    isRoot && sp.store
      ? sp.store === 'platform'
        ? 'platform'
        : storeNameById.has(sp.store)
          ? sp.store
          : 'all'
      : 'all';

  const rawEvents = isRoot
    ? selectedStoreFilter === 'all'
      ? auditRepo.listAll(200)
      : selectedStoreFilter === 'platform'
        ? auditRepo.listAll(200).filter((e) => !e.storeId)
        : auditRepo.listForStore(selectedStoreFilter, 200)
    : auditRepo.listForStore(storeId, 200);

  const chipBase =
    'inline-flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md border px-3 text-xs font-medium transition-colors';
  const chipActive = 'border-primary bg-primary text-primary-foreground';
  const chipIdle = 'border-border bg-background text-muted-foreground hover:border-foreground/30 hover:text-foreground';

  return (
    <div>
      <PageHeader
        title="Audit log"
        description={
          isRoot
            ? 'Platform-wide activity across every branch: logins, role changes, transfers, and store events. Append-only.'
            : 'Activity for this store: logins, role changes, transfers, and price edits. Append-only.'
        }
      />

      {isRoot && stores.length > 1 && (
        <div className="scroll-thin mb-4 flex flex-nowrap items-center gap-2 overflow-x-auto pb-1 sm:flex-wrap sm:overflow-visible">
          <Link href="/settings/audit" className={`${chipBase} ${selectedStoreFilter === 'all' ? chipActive : chipIdle}`}>
            All stores
          </Link>
          {stores.map((s) => (
            <Link
              key={s.id}
              href={`/settings/audit?store=${encodeURIComponent(s.id)}`}
              className={`${chipBase} ${selectedStoreFilter === s.id ? chipActive : chipIdle}`}
            >
              {s.name}
            </Link>
          ))}
          <Link
            href="/settings/audit?store=platform"
            className={`${chipBase} ${selectedStoreFilter === 'platform' ? chipActive : chipIdle}`}
          >
            Platform / Auth
          </Link>
        </div>
      )}

      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base">{rawEvents.length} recent event{rawEvents.length === 1 ? '' : 's'}</CardTitle>
          <CardDescription>Immutable record retained for compliance and dispute resolution.</CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          {rawEvents.length === 0 ? (
            <div className="p-6">
              <EmptyState
                icon={<ShieldCheck className="h-6 w-6" />}
                title="No activity yet"
                description="Security-relevant actions will appear here as they happen."
              />
            </div>
          ) : (
            <div className="divide-y">
              {rawEvents.map((event) => {
                const eventStoreName = event.storeId ? storeNameById.get(event.storeId) : null;
                return (
                  <div key={event.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-sm">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge variant={actionVariant(event.action)}>{actionLabel(event.action)}</Badge>
                        <span className="font-medium">{event.actorEmail ?? 'unknown'}</span>
                        {isRoot && (
                          <span className="text-xs text-muted-foreground">
                            · {eventStoreName ?? (event.storeId ? 'Former store' : 'Platform')}
                          </span>
                        )}
                      </div>
                      {event.metadataJson !== '{}' && (
                        <div className="mt-1 truncate text-xs text-muted-foreground">
                          {(() => {
                            try {
                              const meta = JSON.parse(event.metadataJson) as Record<string, unknown>;
                              return Object.entries(meta)
                                .map(([key, value]) => `${key}: ${value}`)
                                .join(' · ');
                            } catch {
                              return event.metadataJson;
                            }
                          })()}
                        </div>
                      )}
                    </div>
                    <time className="shrink-0 text-xs tabular-nums text-muted-foreground">
                      {new Date(event.createdAt).toLocaleString()}
                    </time>
                  </div>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
