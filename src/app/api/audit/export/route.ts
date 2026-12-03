import { NextResponse } from 'next/server';
import { can, isRootUser, requireActiveStore } from '@/lib/auth/guards';
import { Permission } from '@/lib/rbac';
import { buildCsv } from '@/lib/csv';
import { auditRepo } from '@/lib/db/repositories/audit.repo';
import { storesRepo } from '@/lib/db/repositories/stores.repo';

function domainPrefixList(domain: string | null): string[] | null {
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

export async function GET(request: Request) {
  const { storeId, roles, session } = await requireActiveStore();
  if (!can(roles, Permission.AuditRead)) {
    return new NextResponse('Forbidden', { status: 403 });
  }

  const isRoot = await isRootUser(session);
  const url = new URL(request.url);
  const storeParam = url.searchParams.get('store');
  const domain = url.searchParams.get('domain');
  const actor = url.searchParams.get('actor') ?? undefined;
  const from = url.searchParams.get('from');
  const to = url.searchParams.get('to');
  const q = url.searchParams.get('q') ?? undefined;

  const stores = isRoot ? storesRepo.list() : [];
  const storeNameById = new Map(stores.map((s) => [s.id, s.name]));

  // Tenant boundary: non-root users are always confined to their active store.
  const effectiveStoreId = isRoot
    ? storeParam && storeParam !== 'all' && storeParam !== 'platform' && storeNameById.has(storeParam)
      ? storeParam
      : undefined
    : storeId;

  const fromISO = from && /^\d{4}-\d{2}-\d{2}$/.test(from) ? `${from}T00:00:00.000Z` : undefined;
  const toISO = to && /^\d{4}-\d{2}-\d{2}$/.test(to) ? `${to}T23:59:59.999Z` : undefined;

  let events = auditRepo.query({
    storeId: effectiveStoreId,
    actorEmail: actor,
    fromISO,
    toISO,
    search: q,
    limit: 500,
  });

  if (isRoot && storeParam === 'platform') {
    events = events.filter((e) => !e.storeId);
  }

  const prefixes = domainPrefixList(domain);
  if (prefixes) {
    events = events.filter((e) => prefixes.some((p) => e.action.startsWith(p)));
  }

  const headers = [
    'Timestamp',
    'Action',
    'Actor Email',
    ...(isRoot ? ['Store'] : []),
    'Entity Type',
    'Entity ID',
    'Details JSON',
  ];

  const rows = events.map((e) => [
    e.createdAt,
    e.action,
    e.actorEmail ?? '',
    ...(isRoot ? [e.storeId ? (storeNameById.get(e.storeId) ?? 'Former store') : 'Platform'] : []),
    e.entityType ?? '',
    e.entityId ?? '',
    e.metadataJson,
  ]);

  const csv = `\ufeff${buildCsv(headers, rows)}`;
  const stamp = new Date().toISOString().slice(0, 10);
  return new NextResponse(csv, {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="audit-log-${stamp}.csv"`,
      'Cache-Control': 'no-store',
    },
  });
}
