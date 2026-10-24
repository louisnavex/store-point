'use client';

import {
  Area,
  Bar,
  CartesianGrid,
  ComposedChart,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { formatMoney } from '@/lib/utils';
import type { FinanceDailyPoint } from '@/lib/db/repositories/finance.repo';

export function FinanceChart({
  series,
  currency,
  currencySymbol,
}: {
  series: FinanceDailyPoint[];
  currency: string;
  currencySymbol?: string;
}) {
  const data = series.map((point) => ({
    label: point.label,
    balance: point.balanceCents / 100,
    net: point.netCents / 100,
  }));

  return (
    <div className="h-72 w-full">
      <ResponsiveContainer>
        <ComposedChart data={data} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
          <CartesianGrid stroke="hsl(var(--border))" strokeDasharray="3 3" />
          <XAxis dataKey="label" tick={{ fontSize: 11 }} stroke="hsl(var(--muted-foreground))" />
          <YAxis tick={{ fontSize: 11 }} stroke="hsl(var(--muted-foreground))" width={60} />
          <Tooltip
            contentStyle={{
              background: 'hsl(var(--popover))',
              border: '1px solid hsl(var(--border))',
              borderRadius: 8,
              fontSize: 12,
            }}
            formatter={(value: number, name: string) => [
              formatMoney(Math.round(value * 100), currency, currencySymbol),
              name === 'balance' ? 'Total cash' : 'Net movement',
            ]}
          />
          <Legend wrapperStyle={{ fontSize: 12 }} />
          <Area
            type="monotone"
            dataKey="balance"
            name="Total cash"
            stroke="hsl(var(--primary))"
            fill="hsl(var(--primary))"
            fillOpacity={0.12}
            strokeWidth={2.5}
          />
          <Bar dataKey="net" name="Net movement" fill="hsl(var(--success))" radius={[3, 3, 0, 0]} />
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  );
}
