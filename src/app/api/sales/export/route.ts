import { NextResponse } from 'next/server';
import { requireActiveStore, can } from '@/lib/auth/guards';
import { Permission } from '@/lib/rbac';
import { salesRepo } from '@/lib/db/repositories/sales.repo';
import { storesRepo } from '@/lib/db/repositories/stores.repo';

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MS = 86_400_000;

/** RFC-4180 escaping + a guard against spreadsheet formula injection. */
function csvCell(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return '';
  let s = String(value);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function money(cents: number): string {
  return (cents / 100).toFixed(2);
}

export async function GET(req: Request) {
  const { storeId, roles } = await requireActiveStore();
  if (!can(roles, Permission.SalesRead)) {
    return new NextResponse('Forbidden', { status: 403 });
  }
  const store = storesRepo.byId(storeId);
  if (!store) return new NextResponse('Not found', { status: 404 });

  const url = new URL(req.url);
  const fromParam = url.searchParams.get('from');
  const toParam = url.searchParams.get('to');

  const to = toParam ? new Date(toParam) : new Date();
  const from = fromParam ? new Date(fromParam) : new Date(to.getTime() - 29 * DAY_MS);
  if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime())) {
    return new NextResponse('Invalid date range', { status: 400 });
  }
  // A bare `to` date means the whole day, so make the upper bound exclusive of
  // the following midnight rather than of that day's 00:00.
  const toExclusive = toParam && DATE_ONLY.test(toParam) ? new Date(to.getTime() + DAY_MS) : to;

  const rows = salesRepo.exportRows(storeId, from.toISOString(), toExclusive.toISOString());

  const currency = store.currency;
  const header = [
    'Receipt',
    'Date',
    'Status',
    'Payment method',
    'Customer',
    'Cashier',
    'Items',
    `Subtotal (${currency})`,
    `Discount (${currency})`,
    `Total (${currency})`,
    `Refunds (${currency})`,
  ];

  const lines = [header.map(csvCell).join(',')];
  for (const r of rows) {
    lines.push(
      [
        csvCell(r.receiptNumber),
        csvCell(new Date(r.createdAt).toISOString()),
        csvCell(r.status.replace('_', ' ')),
        csvCell(r.paymentMethod),
        csvCell(r.customerName ?? ''),
        csvCell(r.cashierName ?? ''),
        csvCell(r.itemsCount),
        csvCell(money(r.subtotalCents)),
        csvCell(money(r.discountCents)),
        csvCell(money(r.totalCents)),
        csvCell(money(r.refundsCents)),
      ].join(','),
    );
  }

  // UTF-8 BOM keeps Excel from mangling currency symbols and names.
  const csv = `\ufeff${lines.join('\r\n')}\r\n`;
  const stamp = toExclusive.toISOString().slice(0, 10);

  return new NextResponse(csv, {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="sales-${stamp}.csv"`,
      'Cache-Control': 'no-store',
    },
  });
}
