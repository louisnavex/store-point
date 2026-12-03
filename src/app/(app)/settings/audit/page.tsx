import Link from 'next/link';
import { redirect } from 'next/navigation';
import { isRootUser, requireActiveStore, can } from '@/lib/auth/guards';
import { Permission } from '@/lib/rbac';
import { auditRepo } from '@/lib/db/repositories/audit.repo';
import { storesRepo } from '@/lib/db/repositories/stores.repo';
import { PageHeader } from '@/components/ui/page-header';
import { AuditLogClient, type AuditEventItem } from './audit-client';

export const dynamic = 'force-dynamic';

export type AuditDomainFilter = 'all' | 'auth' | 'catalog' | 'sales' | 'finance' | 'staff';

function domainPrefixList(domain: string | undefined): string[] | null {
  switch (domain) {
    case 'auth':
      return ['auth.'];
    case 'catalog':
      return ['product.', 'inventory.'];
    case 'sales':
      return ['sale.', 'refund.', 'storefront.', 'pos.'];
    case 'finance':
      return ['finance.', 'transfer.', 'purchase.', 'supplier.', 'procurement.'];
    case 'staff':
      return ['user.', 'store.', 'announcement.'];
    default:
      return null;
  }
}

export default async function AuditPage({
  searchParams,
}: {
  searchParams: Promise<{
    store?: string;
    domain?: string;
    actor?: string;
    from?: string;
    to?: string;
    q?: string;
  }>;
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

  const domain: AuditDomainFilter =
    sp.domain === 'auth' ||
    sp.domain === 'catalog' ||
    sp.domain === 'sales' ||
    sp.domain === 'finance' ||
    sp.domain === 'staff'
      ? sp.domain
      : 'all';

  const actorFilter = sp.actor?.trim() ?? '';
  const fromFilter = sp.from && /^\d{4}-\d{2}-\d{2}$/.test(sp.from) ? sp.from : '';
  const toFilter = sp.to && /^\d{4}-\d{2}-\d{2}$/.test(sp.to) ? sp.to : '';
  const queryFilter = sp.q?.trim() ?? '';

  const effectiveStoreId = isRoot
    ? selectedStoreFilter !== 'all' && selectedStoreFilter !== 'platform'
      ? selectedStoreFilter
      : undefined
    : storeId;

  let rawEvents = auditRepo.query({
    storeId: effectiveStoreId,
    actorEmail: actorFilter || undefined,
    fromISO: fromFilter ? `${fromFilter}T00:00:00.000Z` : undefined,
    toISO: toFilter ? `${toFilter}T23:59:59.999Z` : undefined,
    search: queryFilter || undefined,
    limit: 500,
  });

  if (isRoot && selectedStoreFilter === 'platform') {
    rawEvents = rawEvents.filter((e) => !e.storeId);
  }

  const prefixes = domainPrefixList(domain);
  if (prefixes) {
    rawEvents = rawEvents.filter((e) => prefixes.some((p) => e.action.startsWith(p)));
  }

  const events: AuditEventItem[] = rawEvents.map((event) => ({
    id: event.id,
    action: event.action,
    actorEmail: event.actorEmail,
    storeName: isRoot
      ? event.storeId
        ? (storeNameById.get(event.storeId) ?? 'Former store')
        : 'Platform'
      : null,
    entityType: event.entityType,
    entityId: event.entityId,
    metadataJson: event.metadataJson,
    createdAt: event.createdAt,
  }));

  const chipBase =
    'inline-flex h-9 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md border px-3 text-xs font-medium transition-colors';
  const chipActive = 'border-primary bg-primary text-primary-foreground';
  const chipIdle = 'border-border bg-background text-muted-foreground hover:border-foreground/30 hover:text-foreground';

  function storeHref(targetStore: string) {
    const params = new URLSearchParams();
    if (targetStore !== 'all') params.set('store', targetStore);
    if (domain !== 'all') params.set('domain', domain);
    if (actorFilter) params.set('actor', actorFilter);
    if (fromFilter) params.set('from', fromFilter);
    if (toFilter) params.set('to', toFilter);
    if (queryFilter) params.set('q', queryFilter);
    const qs = params.toString();
    return qs ? `/settings/audit?${qs}` : '/settings/audit';
  }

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
          <Link href={storeHref('all')} className={`${chipBase} ${selectedStoreFilter === 'all' ? chipActive : chipIdle}`}>
            All stores
          </Link>
          {stores.map((s) => (
            <Link
              key={s.id}
              href={storeHref(s.id)}
              className={`${chipBase} ${selectedStoreFilter === s.id ? chipActive : chipIdle}`}
            >
              {s.name}
            </Link>
          ))}
          <Link
            href={storeHref('platform')}
            className={`${chipBase} ${selectedStoreFilter === 'platform' ? chipActive : chipIdle}`}
          >
            Platform / Auth
          </Link>
        </div>
      )}

      <AuditLogClient
        events={events}
        isRoot={isRoot}
        selectedStoreFilter={selectedStoreFilter}
        initialDomain={domain}
        initialActor={actorFilter}
        initialFrom={fromFilter}
        initialTo={toFilter}
        initialQuery={queryFilter}
      />
    </div>
  );
}
