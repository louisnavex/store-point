'use client';

import * as React from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { AlertTriangle, Award, BarChart3, Download, Store as StoreIcon, TrendingUp, Users } from 'lucide-react';
import type { ConsolidatedNetworkReport } from '@/lib/db/repositories/multistore.repo';
import type { NetworkPeriod } from './page';
import { formatMoney } from '@/lib/utils';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';
import { Input } from '@/components/ui/input';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';

const PRESETS: Array<{ id: Exclude<NetworkPeriod, 'custom'>; label: string }> = [
  { id: 'today', label: 'Today' },
  { id: '7d', label: 'Last 7 days' },
  { id: 'month', label: 'This month' },
  { id: '30d', label: 'Last 30 days' },
];

export function NetworkReportClient({
  report,
  period,
  fromDate,
  toDate,
  periodLabel,
}: {
  report: ConsolidatedNetworkReport;
  period: NetworkPeriod;
  fromDate: string;
  toDate: string;
  periodLabel: string;
}) {
  const router = useRouter();
  const [customFrom, setCustomFrom] = React.useState(fromDate);
  const [customTo, setCustomTo] = React.useState(toDate);

  React.useEffect(() => {
    setCustomFrom(fromDate);
    setCustomTo(toDate);
  }, [fromDate, toDate]);

  function applyCustom(e: React.FormEvent) {
    e.preventDefault();
    if (!customFrom || !customTo) return;
    const [start, end] = customFrom <= customTo ? [customFrom, customTo] : [customTo, customFrom];
    router.push(`/reports/network?from=${encodeURIComponent(start)}&to=${encodeURIComponent(end)}`);
  }

  const exportUrl =
    period === 'custom'
      ? `/api/reports/network/export?from=${encodeURIComponent(fromDate)}&to=${encodeURIComponent(toDate)}`
      : `/api/reports/network/export?period=${encodeURIComponent(period)}`;

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="scroll-thin inline-flex max-w-full overflow-x-auto rounded-lg border bg-muted/50 p-1">
          {PRESETS.map((item) => {
            const active = period === item.id;
            return (
              <Link
                key={item.id}
                href={`/reports/network?period=${item.id}`}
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

        <div className="flex flex-wrap items-center gap-2">
          <form onSubmit={applyCustom} className="flex flex-wrap items-center gap-2">
            <Input
              type="date"
              value={customFrom}
              onChange={(e) => setCustomFrom(e.target.value)}
              aria-label="From date"
              className="h-9 w-auto text-xs"
            />
            <span className="text-xs text-muted-foreground">to</span>
            <Input
              type="date"
              value={customTo}
              onChange={(e) => setCustomTo(e.target.value)}
              aria-label="To date"
              className="h-9 w-auto text-xs"
            />
            <Button type="submit" size="sm" variant="secondary" className="h-9">
              Apply
            </Button>
          </form>

          <Button asChild variant="outline" size="sm" className="h-9 shrink-0">
            <a href={exportUrl}>
              <Download className="h-4 w-4" /> Export CSV
            </a>
          </Button>
        </div>
      </div>

      {report.currencyTotals.length === 0 ? (
        <Card>
          <CardContent className="p-6">
            <EmptyState
              icon={<BarChart3 className="h-6 w-6" />}
              title="No store financial data visible"
              description="Ask a store manager or root admin for sales, profit, or finance read access to inspect consolidated branch performance."
            />
          </CardContent>
        </Card>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {report.currencyTotals.map((cur) => {
            const sym = cur.currencySymbol;
            return (
              <Card key={cur.currency}>
                <CardHeader className="pb-2">
                  <div className="flex items-center justify-between gap-2">
                    <CardDescription>
                      {cur.currency} · {cur.storeCount} branch{cur.storeCount === 1 ? '' : 'es'}
                    </CardDescription>
                    <Badge variant="outline">{periodLabel}</Badge>
                  </div>
                  <CardTitle className="text-2xl tabular-nums">
                    {formatMoney(cur.netSalesCents, cur.currency, sym)}
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-1.5 text-xs text-muted-foreground tabular-nums">
                  <div className="flex items-center justify-between">
                    <span>Gross sales ({cur.salesCount} orders)</span>
                    <span className="font-medium text-foreground">
                      {formatMoney(cur.grossSalesCents, cur.currency, sym)}
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span>Refunds</span>
                    <span>{formatMoney(cur.refundsCents, cur.currency, sym)}</span>
                  </div>
                  {cur.profitCents !== null && (
                    <div className="flex items-center justify-between">
                      <span>Estimated net profit</span>
                      <span className="font-medium text-emerald-600 dark:text-emerald-400">
                        {formatMoney(cur.profitCents, cur.currency, sym)}
                      </span>
                    </div>
                  )}
                  {cur.cashBalanceCents !== null && (
                    <div className="flex items-center justify-between border-t pt-1.5">
                      <span>Current branch balances</span>
                      <span className="font-medium text-foreground">
                        {formatMoney(cur.cashBalanceCents, cur.currency, sym)}
                      </span>
                    </div>
                  )}
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <StoreIcon className="h-4 w-4 text-primary" />
            Branch comparison ({periodLabel})
          </CardTitle>
          <CardDescription>
            Side-by-side performance across all authorized branches ordered by net sales.
          </CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          {report.branchRows.length === 0 ? (
            <div className="p-6 text-sm text-muted-foreground">No branches match your permissions.</div>
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Branch</TableHead>
                    <TableHead className="text-right">Orders</TableHead>
                    <TableHead className="text-right">Items</TableHead>
                    <TableHead className="text-right">Gross sales</TableHead>
                    <TableHead className="text-right">Refunds</TableHead>
                    <TableHead className="text-right">Net sales</TableHead>
                    <TableHead className="text-right">Profit</TableHead>
                    <TableHead className="text-right">Current cash</TableHead>
                    <TableHead className="text-right">Low stock</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {report.branchRows.map((row) => (
                    <TableRow key={row.storeId}>
                      <TableCell>
                        <div className="font-medium">{row.storeName}</div>
                        <div className="text-xs text-muted-foreground">
                          /{row.storeSlug} · {row.currency}
                        </div>
                      </TableCell>
                      <TableCell className="text-right tabular-nums">{row.salesCount}</TableCell>
                      <TableCell className="text-right tabular-nums">{row.itemsSold}</TableCell>
                      <TableCell className="text-right tabular-nums">
                        {formatMoney(row.grossSalesCents, row.currency, row.currencySymbol)}
                      </TableCell>
                      <TableCell className="text-right tabular-nums text-muted-foreground">
                        {formatMoney(row.refundsCents, row.currency, row.currencySymbol)}
                      </TableCell>
                      <TableCell className="text-right font-semibold tabular-nums">
                        {formatMoney(row.netSalesCents, row.currency, row.currencySymbol)}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">
                        {row.profitCents !== null
                          ? formatMoney(row.profitCents, row.currency, row.currencySymbol)
                          : '—'}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">
                        {row.cashBalanceCents !== null
                          ? formatMoney(row.cashBalanceCents, row.currency, row.currencySymbol)
                          : '—'}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">
                        {row.lowStockCount === null ? (
                          '—'
                        ) : row.lowStockCount > 0 ? (
                          <Badge variant="warning" className="gap-1">
                            <AlertTriangle className="h-3 w-3" /> {row.lowStockCount}
                          </Badge>
                        ) : (
                          <span className="text-xs text-muted-foreground">0</span>
                        )}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>

      <div className="grid gap-5 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <TrendingUp className="h-4 w-4 text-primary" />
              Top SKUs across network
            </CardTitle>
            <CardDescription>
              Highest-revenue SKUs aggregated by currency across branches.
            </CardDescription>
          </CardHeader>
          <CardContent className="p-0">
            {report.topProducts.length === 0 ? (
              <div className="p-6 text-sm text-muted-foreground">No items sold in this period.</div>
            ) : (
              <div className="overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Product / SKU</TableHead>
                      <TableHead className="text-right">Qty</TableHead>
                      <TableHead className="text-right">Revenue</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {report.topProducts.map((item) => (
                      <TableRow key={`${item.currency}:${item.sku}`}>
                        <TableCell>
                          <div className="font-medium">{item.name}</div>
                          <div className="text-xs text-muted-foreground">
                            <span className="font-mono">{item.sku}</span> · {item.storeNames.join(', ')}
                          </div>
                        </TableCell>
                        <TableCell className="text-right tabular-nums">{item.qtySold}</TableCell>
                        <TableCell className="text-right font-semibold tabular-nums">
                          {formatMoney(item.revenueCents, item.currency, item.currencySymbol)}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <Users className="h-4 w-4 text-primary" />
              Top cashiers
            </CardTitle>
            <CardDescription>
              Staff sales totals across branches in the selected window.
            </CardDescription>
          </CardHeader>
          <CardContent className="p-0">
            {report.cashierRows.length === 0 ? (
              <div className="p-6 text-sm text-muted-foreground">No cashier sales recorded in this period.</div>
            ) : (
              <div className="overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Staff</TableHead>
                      <TableHead>Branch</TableHead>
                      <TableHead className="text-right">Sales</TableHead>
                      <TableHead className="text-right">Gross volume</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {report.cashierRows.map((c, idx) => (
                      <TableRow key={`${c.storeId}:${c.cashierId}`}>
                        <TableCell className="font-medium">
                          <span className="inline-flex items-center gap-1.5">
                            {idx === 0 && <Award className="h-3.5 w-3.5 text-amber-500" />}
                            {c.cashierName}
                          </span>
                        </TableCell>
                        <TableCell className="text-xs text-muted-foreground">{c.storeName}</TableCell>
                        <TableCell className="text-right tabular-nums">{c.salesCount}</TableCell>
                        <TableCell className="text-right font-semibold tabular-nums">
                          {formatMoney(c.grossSalesCents, c.currency, c.currencySymbol)}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
