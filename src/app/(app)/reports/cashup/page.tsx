import Link from 'next/link';
import { requireActiveStore, can } from '@/lib/auth/guards';
import { Permission } from '@/lib/rbac';
import { Button } from '@/components/ui/button';
import { salesRepo } from '@/lib/db/repositories/sales.repo';
import { storesRepo } from '@/lib/db/repositories/stores.repo';
import { productsRepo } from '@/lib/db/repositories/products.repo';
import { PageHeader } from '@/components/ui/page-header';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Badge } from '@/components/ui/badge';
import { SalesChart } from './sales-chart';
import { formatMoney, getCurrencySymbol } from '@/lib/utils';
import { Calculator, Landmark, Receipt, ShoppingCart, Wallet, TrendingDown } from 'lucide-react';

export default async function CashUpPage() {
  const { storeId, roles } = await requireActiveStore();
  if (!can(roles, Permission.ReportsCashup)) {
    return (
      <div>
        <PageHeader title="Daily cash-up" />
        <p className="text-muted-foreground">You don't have access to this report.</p>
      </div>
    );
  }
  const store = storesRepo.byId(storeId)!;
  const sym = getCurrencySymbol(store.brandJson);
  const today = salesRepo.dailySummary(storeId, new Date());
  const series = salesRepo.dailyTimeSeries(storeId, 14);
  const lowStock = productsRepo.lowStock(storeId, 8);
  const shifts = salesRepo.listShifts(storeId, 20);

  const paymentRows = Object.entries(today.byPaymentMethod).map(([k, v]) => ({ method: k, ...v }));

  return (
    <div>
      <PageHeader
        title="Daily cash-up"
        description={`Summary for ${new Date().toLocaleDateString(undefined, { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' })}`}
        actions={
          can(roles, Permission.FinanceRead) ? (
            <Button asChild variant="outline" size="sm">
              <Link href="/finance">
                <Landmark className="h-4 w-4" /> Account balances
              </Link>
            </Button>
          ) : undefined
        }
      />

      <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
        <Stat icon={<ShoppingCart className="h-5 w-5" />} title="Transactions" value={String(today.count)} subtitle="count today" />
        <Stat tone="primary" icon={<Receipt className="h-5 w-5" />} title="Gross sales" value={formatMoney(today.totalCents, store.currency, sym)} subtitle="before refunds" />
        <Stat tone="destructive" icon={<TrendingDown className="h-5 w-5" />} title="Refunds" value={formatMoney(today.refundsCents, store.currency, sym)} subtitle={`${today.refundsCount} refunded`} />
        <Stat tone="success" icon={<Wallet className="h-5 w-5" />} title="Net cash" value={formatMoney(today.totalCents - today.refundsCents, store.currency, sym)} subtitle="sales − refunds" />
      </div>

      <div className="mt-6 grid gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle>Last 14 days</CardTitle>
            <CardDescription>Daily sales trend</CardDescription>
          </CardHeader>
          <CardContent>
            <SalesChart series={series} currency={store.currency} currencySymbol={sym} />
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Payment breakdown</CardTitle>
            <CardDescription>Today, by method</CardDescription>
          </CardHeader>
          <CardContent>
            {paymentRows.length === 0 ? (
              <p className="text-sm text-muted-foreground">No transactions yet.</p>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Method</TableHead>
                    <TableHead className="text-right">Count</TableHead>
                    <TableHead className="text-right">Amount</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {paymentRows.map((r) => (
                    <TableRow key={r.method}>
                      <TableCell className="capitalize">{r.method}</TableCell>
                      <TableCell className="text-right tabular-nums">{r.count}</TableCell>
                      <TableCell className="text-right font-medium tabular-nums">{formatMoney(r.cents, store.currency, sym)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </CardContent>
        </Card>

        <Card className="lg:col-span-3">
          <CardHeader>
            <CardTitle className="flex items-center gap-2"><Calculator className="h-4 w-4" /> Inventory alerts</CardTitle>
            <CardDescription>Products at or below their low-stock threshold.</CardDescription>
          </CardHeader>
          <CardContent>
            {lowStock.length === 0 ? (
              <p className="text-sm text-muted-foreground">No alerts. You&apos;re well stocked! 🎉</p>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Product</TableHead>
                    <TableHead className="hidden sm:table-cell">SKU</TableHead>
                    <TableHead className="text-right">Stock</TableHead>
                    <TableHead className="text-right">Threshold</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {lowStock.map((p) => (
                    <TableRow key={p.id}>
                      <TableCell>
                        <div className="font-medium">{p.name}</div>
                        <div className="text-xs text-muted-foreground sm:hidden">{p.sku}</div>
                      </TableCell>
                      <TableCell className="hidden text-muted-foreground sm:table-cell">{p.sku}</TableCell>
                      <TableCell className="text-right"><Badge variant="warning" className="tabular-nums">{p.stockQty}</Badge></TableCell>
                      <TableCell className="text-right tabular-nums">{p.lowStockThreshold}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </CardContent>
        </Card>

        <Card className="lg:col-span-3">
          <CardHeader>
            <CardTitle>Shift drawer sessions</CardTitle>
            <CardDescription>Cash register opens, counts, and over/short variance history.</CardDescription>
          </CardHeader>
          <CardContent>
            {shifts.length === 0 ? (
              <p className="text-sm text-muted-foreground">No shift drawer sessions recorded yet.</p>
            ) : (
              <Table className="min-w-[680px]">
                <TableHeader>
                  <TableRow>
                    <TableHead>Cashier</TableHead>
                    <TableHead>Opened</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead className="text-right">Opening float</TableHead>
                    <TableHead className="text-right">Expected</TableHead>
                    <TableHead className="text-right">Counted</TableHead>
                    <TableHead className="text-right">Variance</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {shifts.map((s) => {
                    const liveExpected =
                      s.status === 'open'
                        ? salesRepo.expectedCashForShift(storeId, s.openedAt, s.openingFloatCents)
                            .expectedCashCents
                        : s.expectedCashCents;
                    const variance = s.varianceCents;
                    return (
                      <TableRow key={s.id}>
                        <TableCell>
                          <div className="font-medium">{s.cashierName}</div>
                          {s.note ? (
                            <div className="text-xs text-muted-foreground">{s.note}</div>
                          ) : null}
                        </TableCell>
                        <TableCell className="text-xs text-muted-foreground tabular-nums">
                          {new Date(s.openedAt).toLocaleString()}
                          {s.closedAt ? (
                            <div>Closed {new Date(s.closedAt).toLocaleString()}</div>
                          ) : null}
                        </TableCell>
                        <TableCell>
                          <Badge variant={s.status === 'open' ? 'secondary' : 'muted'} className="capitalize">
                            {s.status}
                          </Badge>
                        </TableCell>
                        <TableCell className="text-right tabular-nums">
                          {formatMoney(s.openingFloatCents, store.currency, sym)}
                        </TableCell>
                        <TableCell className="text-right tabular-nums">
                          {liveExpected !== null ? formatMoney(liveExpected, store.currency, sym) : '—'}
                        </TableCell>
                        <TableCell className="text-right tabular-nums">
                          {s.countedCashCents !== null
                            ? formatMoney(s.countedCashCents, store.currency, sym)
                            : '—'}
                        </TableCell>
                        <TableCell className="text-right tabular-nums">
                          {variance === null ? (
                            <span className="text-muted-foreground">Open</span>
                          ) : (
                            <Badge
                              variant={
                                variance === 0 ? 'secondary' : variance > 0 ? 'default' : 'destructive'
                              }
                            >
                              {variance > 0 ? '+' : ''}
                              {formatMoney(variance, store.currency, sym)}
                            </Badge>
                          )}
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

function Stat({
  title,
  value,
  subtitle,
  icon,
  tone = 'default',
}: {
  title: string;
  value: string;
  subtitle: string;
  icon: React.ReactNode;
  tone?: 'default' | 'primary' | 'success' | 'destructive';
}) {
  const ring = {
    default: 'bg-muted text-foreground',
    primary: 'bg-primary/15 text-primary',
    success: 'bg-success/15 text-success',
    destructive: 'bg-destructive/15 text-destructive',
  }[tone];
  return (
    <Card>
      <CardContent className="flex items-start justify-between gap-2 p-4 sm:p-5">
        <div className="min-w-0">
          <div className="truncate text-[11px] uppercase tracking-wide text-muted-foreground sm:text-xs">{title}</div>
          <div className="mt-1 break-words text-xl font-semibold tracking-tight tabular-nums sm:text-2xl">{value}</div>
          <div className="mt-1 text-[11px] text-muted-foreground sm:text-xs">{subtitle}</div>
        </div>
        <div className={`hidden h-10 w-10 shrink-0 items-center justify-center rounded-md sm:flex ${ring}`}>{icon}</div>
      </CardContent>
    </Card>
  );
}
