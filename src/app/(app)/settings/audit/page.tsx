import Link from 'next/link';
import { redirect } from 'next/navigation';
import { isRootUser, requireActiveStore, can } from '@/lib/auth/guards';
import { Permission } from '@/lib/rbac';
import { auditRepo } from '@/lib/db/repositories/audit.repo';
import { storesRepo } from '@/lib/db/repositories/stores.repo';
import { PageHeader } from '@/components/ui/page-header';
import { AuditLogClient, type AuditEventItem } from './audit-client';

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

      <AuditLogClient events={events} isRoot={isRoot} />
    </div>
  );
}
