import { NextResponse } from 'next/server';
import { isRootUser, requireUser } from '@/lib/auth/guards';
import { buildCsv } from '@/lib/csv';
import { membershipsRepo } from '@/lib/db/repositories/memberships.repo';
import { multistoreRepo } from '@/lib/db/repositories/multistore.repo';
import { Permission } from '@/lib/rbac';

function money(cents: number | null): string {
  if (cents === null) return '';
  return (cents / 100).toFixed(2);
}

function resolveExportRange(url: URL): { fromISO: string; toISO: string; stamp: string } {
  const from = url.searchParams.get('from');
  const to = url.searchParams.get('to');
  if (
    from &&
    to &&
    /^\d{4}-\d{2}-\d{2}$/.test(from) &&
    /^\d{4}-\d{2}-\d{2}$/.test(to) &&
    from <= to
  ) {
    const start = new Date(`${from}T00:00:00.000Z`);
    const end = new Date(`${to}T00:00:00.000Z`);
    end.setUTCDate(end.getUTCDate() + 1);
    return {
      fromISO: start.toISOString(),
      toISO: end.toISOString(),
      stamp: `${from}_to_${to}`,
    };
  }

  const period = url.searchParams.get('period');
  const now = new Date();
  const start = new Date(now);
  start.setHours(0, 0, 0, 0);
  const end = new Date(start);
  end.setDate(end.getDate() + 1);

  if (period === 'today') {
    return { fromISO: start.toISOString(), toISO: end.toISOString(), stamp: 'today' };
  }
  if (period === '7d') {
    start.setDate(start.getDate() - 6);
    return { fromISO: start.toISOString(), toISO: end.toISOString(), stamp: 'last-7d' };
  }
  if (period === 'month') {
    start.setDate(1);
    return { fromISO: start.toISOString(), toISO: end.toISOString(), stamp: 'this-month' };
  }
  start.setDate(start.getDate() - 29);
  return { fromISO: start.toISOString(), toISO: end.toISOString(), stamp: 'last-30d' };
}

export async function GET(request: Request) {
  const session = await requireUser();
  const userId = session.userId!;
  const isRoot = await isRootUser(session);
  const memberships = membershipsRepo.forUser(userId);
  if (!isRoot && memberships.length <= 1) {
    return new NextResponse('Forbidden', { status: 403 });
  }

  const permittedStores = new Set([
    ...multistoreRepo.authorizedStoresWithPermission(userId, isRoot, Permission.SalesRead).map((s) => s.id),
    ...multistoreRepo.authorizedStoresWithPermission(userId, isRoot, Permission.ReportsProfit).map((s) => s.id),
    ...multistoreRepo.authorizedStoresWithPermission(userId, isRoot, Permission.FinanceRead).map((s) => s.id),
  ]);
  if (permittedStores.size === 0) {
    return new NextResponse('Forbidden', { status: 403 });
  }

  const range = resolveExportRange(new URL(request.url));
  const report = multistoreRepo.getConsolidatedReport(userId, isRoot, {
    fromISO: range.fromISO,
    toISO: range.toISO,
  });

  const headers = [
    'Branch Name',
    'Branch Slug',
    'Currency',
    'Orders',
    'Items Sold',
    'Gross Sales',
    'Refunds',
    'Net Sales',
    'Estimated Profit',
    'Current Cash Balance',
    'Low Stock Alerts',
  ];

  const rows = report.branchRows.map((row) => [
    row.storeName,
    row.storeSlug,
    row.currency,
    row.salesCount,
    row.itemsSold,
    money(row.grossSalesCents),
    money(row.refundsCents),
    money(row.netSalesCents),
    money(row.profitCents),
    money(row.cashBalanceCents),
    row.lowStockCount ?? '',
  ]);

  const csv = `\ufeff${buildCsv(headers, rows)}`;
  return new NextResponse(csv, {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="network-report-${range.stamp}.csv"`,
      'Cache-Control': 'no-store',
    },
  });
}
