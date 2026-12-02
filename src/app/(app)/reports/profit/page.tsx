import Link from 'next/link';
import { requireActiveStore, can } from '@/lib/auth/guards';
import { Permission } from '@/lib/rbac';
import { salesRepo } from '@/lib/db/repositories/sales.repo';
import { storesRepo } from '@/lib/db/repositories/stores.repo';
import { productsRepo } from '@/lib/db/repositories/products.repo';
import { PageHeader } from '@/components/ui/page-header';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { formatMoney, marginPct, getCurrencySymbol } from '@/lib/utils';
import { ProfitClient, type ProfitProductRow } from './profit-client';

type ProfitPeriod = 'today' | '7d' | 'month' | '30d';

const PERIODS: Array<{ id: ProfitPeriod; label: string }> = [
  { id: 'today', label: 'Today' },
  { id: '7d', label: 'Last 7 days' },
  { id: 'month', label: 'This month' },
  { id: '30d', label: 'Last 30 days' },
];

function resolvePeriodRange(period: ProfitPeriod): { start: Date; end: Date; label: string } {
  const now = new Date();
  const end = new Date(now);
  end.setHours(0, 0, 0, 0);
  end.setDate(end.getDate() + 1);

  const start = new Date(now);
  start.setHours(0, 0, 0, 0);

  if (period === 'today') {
    return { start, end, label: 'Today' };
  }
  if (period === '7d') {
    start.setDate(start.getDate() - 6);
    return { start, end, label: 'Last 7 days' };
  }
  if (period === 'month') {
    start.setDate(1);
    return { start, end, label: 'This month' };
  }
  start.setDate(start.getDate() - 29);
  return { start, end, label: 'Last 30 days' };
}

export default async function ProfitPage({
  searchParams,
}: {
  searchParams: Promise<{ period?: string }>;
}) {
  const { storeId, roles } = await requireActiveStore();
  if (!can(roles, Permission.ReportsProfit)) {
    return (
      <div>
        <PageHeader title="Profit report" />
        <p className="text-muted-foreground">You don&apos;t have access to profit information.</p>
      </div>
    );
  }

  const sp = await searchParams;
  const period: ProfitPeriod =
    sp.period === '7d' || sp.period === 'month' || sp.period === '30d' ? sp.period : 'today';
  const range = resolvePeriodRange(period);

  const store = storesRepo.byId(storeId)!;
  const sym = getCurrencySymbol(store.brandJson);
  const summary = salesRepo.profitSummary(
    storeId,
    range.start.toISOString(),
    range.end.toISOString(),
  );
  const products = productsRepo.list(storeId).filter((p) => p.active);

  const stockProducts = products.filter((p) => p.trackStock === 1);
  const totalStockValue = stockProducts.reduce((a, p) => a + p.costCents * p.stockQty, 0);
  const totalPotentialRev = stockProducts.reduce((a, p) => a + p.sellCents * p.stockQty, 0);
  const stockProfit = totalPotentialRev - totalStockValue;

  const byProductMap = new Map(summary.byProduct.map((b) => [b.productId, b]));
  const rows: ProfitProductRow[] = products.map((p) => {
    const perf = byProductMap.get(p.id);
    const m = marginPct(p.costCents, p.sellCents);
    const markup =
      p.costCents > 0 ? Math.round(((p.sellCents - p.costCents) / p.costCents) * 100) : 0;
    return {
      id: p.id,
      name: p.name,
      sku: p.sku,
      costCents: p.costCents,
      sellCents: p.sellCents,
      marginPct: m,
      markupPct: markup,
      periodQty: perf?.qty ?? 0,
      periodRevenueCents: perf?.revenueCents ?? 0,
      periodProfitCents: perf?.profitCents ?? 0,
    };
  });

  const periodMarginPct =
    summary.revenueCents > 0 ? Math.round((summary.profitCents / summary.revenueCents) * 100) : null;

  return (
    <div>
      <PageHeader
        title="Profit report"
        description="Realized profit, gross margin, inventory upside, and per-product performance."
      />

      <div className="scroll-thin mb-5 inline-flex max-w-full overflow-x-auto rounded-lg border bg-muted/50 p-1">
        {PERIODS.map((item) => {
          const active = period === item.id;
          return (
            <Link
              key={item.id}
              href={`/reports/profit?period=${item.id}`}
              className={`inline-flex h-9 shrink-0 items-center whitespace-nowrap rounded-md px-3.5 text-xs font-medium transition-colors ${
                active
                  ? 'bg-background text-foreground shadow-sm'
                  : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              {item.label}
            </Link>
          );
        })}
      </div>

      <div className="grid gap-4 sm:grid-cols-3">
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-base">{range.label} profit</CardTitle>
            <CardDescription className="tabular-nums">
              {summary.salesCount} sale{summary.salesCount === 1 ? '' : 's'} · {summary.unitsSold} unit{summary.unitsSold === 1 ? '' : 's'} sold
            </CardDescription>
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold tabular-nums">
              {formatMoney(summary.profitCents, store.currency, sym)}
            </div>
            <p className="mt-1 text-xs tabular-nums text-muted-foreground">
              Revenue {formatMoney(summary.revenueCents, store.currency, sym)} · Cost{' '}
              {formatMoney(summary.costCents, store.currency, sym)}
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-base">{range.label} margin</CardTitle>
            <CardDescription>Gross profit share of revenue</CardDescription>
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold tabular-nums">
              {periodMarginPct !== null ? `${periodMarginPct}%` : '—'}
            </div>
            {summary.refundsCents > 0 && (
              <p className="mt-1 text-xs tabular-nums text-muted-foreground">
                Refunds in window: {formatMoney(summary.refundsCents, store.currency, sym)}
              </p>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-base">Stock potential profit</CardTitle>
            <CardDescription>Tracked inventory on hand at sell price</CardDescription>
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold tabular-nums">
              {formatMoney(stockProfit, store.currency, sym)}
            </div>
            <p className="mt-1 text-xs tabular-nums text-muted-foreground">
              Cost {formatMoney(totalStockValue, store.currency, sym)} · Potential{' '}
              {formatMoney(totalPotentialRev, store.currency, sym)}
            </p>
          </CardContent>
        </Card>
      </div>

      <ProfitClient
        currency={store.currency}
        sym={sym}
        periodLabel={range.label}
        rows={rows}
      />
    </div>
  );
}
