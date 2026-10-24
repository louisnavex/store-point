import { NextResponse } from 'next/server';
import { requireActiveStore, can } from '@/lib/auth/guards';
import { Permission } from '@/lib/rbac';
import { financeRepo } from '@/lib/db/repositories/finance.repo';
import { storesRepo } from '@/lib/db/repositories/stores.repo';
import { FINANCE_TRANSACTION_TYPE_LABEL, financeCategoryLabel } from '@/lib/finance-meta';

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MS = 86_400_000;

function parseDate(value: string | null): Date | null {
  if (!value || !DATE_ONLY.test(value)) return null;
  const date = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(date.getTime())) return null;
  return date.toISOString().slice(0, 10) === value ? date : null;
}

/** RFC-4180 escaping plus protection against spreadsheet formula injection. */
function csvCell(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return '';
  let text = String(value);
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function money(cents: number): string {
  return (cents / 100).toFixed(2);
}

export async function GET(req: Request) {
  const { storeId, roles } = await requireActiveStore();
  if (!can(roles, Permission.FinanceRead)) {
    return new NextResponse('Forbidden', { status: 403 });
  }

  const store = storesRepo.byId(storeId);
  if (!store) return new NextResponse('Not found', { status: 404 });

  const url = new URL(req.url);
  const fromParam = url.searchParams.get('from');
  const toParam = url.searchParams.get('to');
  const accountId = url.searchParams.get('accountId') || undefined;
  const to = toParam ? parseDate(toParam) : parseDate(new Date().toISOString().slice(0, 10));
  const from = fromParam
    ? parseDate(fromParam)
    : to
      ? new Date(to.getTime() - 29 * DAY_MS)
      : null;
  if (!from || !to || from > to) {
    return new NextResponse('Invalid date range', { status: 400 });
  }
  if (accountId && !financeRepo.account(storeId, accountId)) {
    return new NextResponse('Account not found', { status: 404 });
  }

  const toExclusive = new Date(to.getTime() + DAY_MS);
  const rows = financeRepo.exportEntries(
    storeId,
    from.toISOString(),
    toExclusive.toISOString(),
    accountId,
  );
  const header = [
    'Date',
    'Transaction ID',
    'Type',
    'Category',
    'Description',
    'Account',
    `In (${store.currency})`,
    `Out (${store.currency})`,
    'Memo',
    'Source type',
    'Source ID',
  ];
  const lines = [header.map(csvCell).join(',')];
  for (const row of rows) {
    lines.push(
      [
        csvCell(new Date(row.occurredAt).toISOString()),
        csvCell(row.transactionId),
        csvCell(FINANCE_TRANSACTION_TYPE_LABEL[row.type]),
        csvCell(financeCategoryLabel(row.category)),
        csvCell(row.description),
        csvCell(row.accountName),
        csvCell(row.amountCents > 0 ? money(row.amountCents) : ''),
        csvCell(row.amountCents < 0 ? money(-row.amountCents) : ''),
        csvCell(row.memo),
        csvCell(row.sourceType),
        csvCell(row.sourceId),
      ].join(','),
    );
  }

  const stamp = toExclusive.toISOString().slice(0, 10);
  const filename = accountId ? `account-statement-${stamp}.csv` : `finance-ledger-${stamp}.csv`;
  return new NextResponse(`\ufeff${lines.join('\r\n')}\r\n`, {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="${filename}"`,
      'Cache-Control': 'no-store',
    },
  });
}
