'use client';

import * as React from 'react';
import {
  Bar,
  CartesianGrid,
  ComposedChart,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { SalesTracking, TrackingPeriod } from '@/lib/db/repositories/sales.repo';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { formatMoney, cn } from '@/lib/utils';
import { TrendingUp, TrendingDown, Minus, Boxes, Receipt, Wallet, ShoppingCart } from 'lucide-react';

interface Props {
  day: SalesTracking;
  week: SalesTracking;
  month: SalesTracking;
  currency: string;
  currencySymbol?: string;
}

const PERIODS: Array<{ value: TrackingPeriod; label: string; capture: string }> = [
  { value: 'day', label: 'Daily', capture: 'today vs yesterday' },
  { value: 'week', label: 'Weekly', capture: 'this week vs last week' },
  { value: 'month', label: 'Monthly', capture: 'this month vs last month' },
];

/** Percent change from `prev` to `cur`, guarding against divide-by-zero. */
function deltaPct(cur: number, prev: number): number {
  if (prev === 0) return cur === 0 ? 0 : 100;
  return Math.round(((cur - prev) / prev) * 1000) / 10;
}

export function TrackingPanel({ day, week, month, currency, currencySymbol }: Props) {
  const [period, setPeriod] = React.useState<TrackingPeriod>('day');
  const data = period === 'day' ? day : period === 'week' ? week : month;
  const active = PERIODS.find((p) => p.value === period)!;

  const chart = data.series.map((b) => ({
    label: b.label,
    gross: b.grossCents / 100,
    net: b.netCents / 100,
    count: b.count,
  }));

  const grossDelta = deltaPct(data.current.grossCents, data.previous.grossCents);
  const countDelta = deltaPct(data.current.count, data.previous.count);

  return (
    <Card className="mb-6">
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3 space-y-0">
        <div>
          <CardTitle>Sales tracking</CardTitle>
          <CardDescription>Daily, weekly, and monthly performance · {active.capture}</CardDescription>
        </div>
        <div className="inline-flex rounded-md border bg-muted/40 p-0.5">
          {PERIODS.map((p) => (
            <button
              key={p.value}
              type="button"
              onClick={() => setPeriod(p.value)}
              className={cn(
                'rounded px-3 py-1.5 text-xs font-medium transition-colors',
                period === p.value
                  ? 'bg-background text-foreground shadow-sm'
                  : 'text-muted-foreground hover:text-foreground',
              )}
            >
              {p.label}
            </button>
          ))}
        </div>
      </CardHeader>
      <CardContent className="space-y-6">
        <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
          <Tile
            title="Gross sales"
            value={formatMoney(data.current.grossCents, currency, currencySymbol)}
            subtitle={`${data.current.count} transaction${data.current.count === 1 ? '' : 's'}`}
            delta={grossDelta}
            icon={<Receipt className="h-5 w-5" />}
            tone="primary"
          />
          <Tile
            title="Net (after refunds)"
            value={formatMoney(data.current.netCents, currency, currencySymbol)}
            subtitle={`− ${formatMoney(data.current.refundsCents, currency, currencySymbol)} refunded`}
            icon={<Wallet className="h-5 w-5" />}
            tone="success"
          />
          <Tile
            title="Items sold"
            value={String(data.current.itemsCount)}
            subtitle={`${data.current.refundsCount} refund${data.current.refundsCount === 1 ? '' : 's'}`}
            icon={<Boxes className="h-5 w-5" />}
          />
          <Tile
            title="Transactions"
            value={String(data.current.count)}
            subtitle={`vs ${data.previous.count} previous`}
            delta={countDelta}
            icon={<ShoppingCart className="h-5 w-5" />}
          />
        </div>

        <div className="grid gap-6 lg:grid-cols-3">
          <div className="lg:col-span-2">
            <div className="h-64 w-full">
              <ResponsiveContainer>
                <ComposedChart data={chart} margin={{ top: 8, right: 12, left: 4, bottom: 0 }}>
                  <CartesianGrid stroke="hsl(var(--border))" strokeDasharray="3 3" />
                  <XAxis dataKey="label" tick={{ fontSize: 11 }} stroke="hsl(var(--muted-foreground))" />
                  <YAxis tick={{ fontSize: 11 }} stroke="hsl(var(--muted-foreground))" />
                  <Tooltip
                    contentStyle={{
                      background: 'hsl(var(--popover))',
                      border: '1px solid hsl(var(--border))',
                      borderRadius: 8,
                      fontSize: 12,
                    }}
                    formatter={(value: number, name: string) => {
                      const cents = Math.round(value * 100);
                      if (name === 'gross') return [formatMoney(cents, currency, currencySymbol), 'Gross'];
                      if (name === 'net') return [formatMoney(cents, currency, currencySymbol), 'Net'];
                      return [value, 'Transactions'];
                    }}
                  />
                  <Bar dataKey="gross" fill="hsl(var(--primary) / 0.25)" radius={[4, 4, 0, 0]} />
                  <Line
                    type="monotone"
                    dataKey="net"
                    stroke="hsl(var(--primary))"
                    strokeWidth={2.5}
                    dot={{ r: 2.5 }}
                  />
                </ComposedChart>
              </ResponsiveContainer>
            </div>
            <p className="mt-2 text-center text-xs text-muted-foreground">
              Bars = gross sales · line = net after refunds
            </p>
          </div>

          <div>
            <div className="mb-2 text-sm font-semibold">Top products</div>
            {data.topProducts.length === 0 ? (
              <p className="text-sm text-muted-foreground">No sales in this period yet.</p>
            ) : (
              <ul className="space-y-2">
                {data.topProducts.map((p, i) => (
                  <li key={p.productId} className="flex items-center justify-between gap-3 rounded-md border px-3 py-2">
                    <div className="flex min-w-0 items-center gap-2">
                      <span className="text-xs font-semibold text-muted-foreground">#{i + 1}</span>
                      <div className="min-w-0">
                        <div className="truncate text-sm font-medium">{p.name}</div>
                        <div className="text-xs text-muted-foreground">SKU {p.sku}</div>
                      </div>
                    </div>
                    <div className="shrink-0 text-right">
                      <div className="text-sm font-semibold">{p.qty}</div>
                      <div className="text-xs text-muted-foreground">
                        {formatMoney(p.revenueCents, currency, currencySymbol)}
                      </div>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </CardContent>
    </Card>
  );
}

function Tile({
  title,
  value,
  subtitle,
  delta,
  icon,
  tone = 'default',
}: {
  title: string;
  value: string;
  subtitle: string;
  delta?: number;
  icon: React.ReactNode;
  tone?: 'default' | 'primary' | 'success';
}) {
  const ring = {
    default: 'bg-muted text-foreground',
    primary: 'bg-primary/15 text-primary',
    success: 'bg-success/15 text-success',
  }[tone];
  return (
    <div className="rounded-lg border p-4">
      <div className="flex items-start justify-between">
        <div className="text-xs uppercase tracking-wide text-muted-foreground">{title}</div>
        <div className={cn('flex h-9 w-9 items-center justify-center rounded-md', ring)}>{icon}</div>
      </div>
      <div className="mt-1 break-words text-xl font-semibold tracking-tight sm:text-2xl">{value}</div>
      <div className="mt-1 flex items-center gap-2 text-xs text-muted-foreground">
        <span>{subtitle}</span>
        {typeof delta === 'number' && <DeltaBadge value={delta} />}
      </div>
    </div>
  );
}

function DeltaBadge({ value }: { value: number }) {
  const up = value > 0;
  const flat = value === 0;
  const Icon = flat ? Minus : up ? TrendingUp : TrendingDown;
  return (
    <Badge variant={flat ? 'muted' : up ? 'success' : 'destructive'} className="gap-1">
      <Icon className="h-3 w-3" />
      {up ? '+' : ''}
      {value}%
    </Badge>
  );
}
