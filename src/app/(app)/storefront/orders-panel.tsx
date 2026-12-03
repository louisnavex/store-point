'use client';

import * as React from 'react';
import Link from 'next/link';
import { format } from 'date-fns';
import { ChevronRight, Download, Search, Tag, X } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { formatMoney } from '@/lib/utils';
import type { StorefrontOrder, StorefrontOrderItem } from '@/lib/types';
import { OrderActions } from './order-actions';
import { FulfillmentForm } from './fulfillment-form';

export interface AdminOrderRow {
  order: StorefrontOrder;
  items: StorefrontOrderItem[];
}

type StatusFilter = 'all' | 'pending' | 'to-fulfill' | 'fulfilled' | 'cancelled';

function csvEscape(value: string): string {
  if (/[",\n\r]/.test(value)) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

export function OrdersPanel({
  storeId,
  canManage,
  rows,
}: {
  storeId: string;
  canManage: boolean;
  rows: AdminOrderRow[];
}) {
  const [query, setQuery] = React.useState('');
  const [status, setStatus] = React.useState<StatusFilter>('all');

  const counts = React.useMemo(() => {
    let pending = 0;
    let toFulfill = 0;
    let fulfilled = 0;
    let cancelled = 0;
    for (const { order } of rows) {
      if (order.status === 'pending') pending += 1;
      else if (order.status === 'paid' && !order.fulfilledAt) toFulfill += 1;
      else if (order.status === 'paid' && order.fulfilledAt) fulfilled += 1;
      else if (order.status === 'cancelled') cancelled += 1;
    }
    return { all: rows.length, pending, toFulfill, fulfilled, cancelled };
  }, [rows]);

  const filtered = React.useMemo(() => {
    const q = query.trim().toLowerCase();
    return rows.filter(({ order }) => {
      if (status === 'pending' && order.status !== 'pending') return false;
      if (status === 'to-fulfill' && !(order.status === 'paid' && !order.fulfilledAt)) return false;
      if (status === 'fulfilled' && !(order.status === 'paid' && !!order.fulfilledAt)) return false;
      if (status === 'cancelled' && order.status !== 'cancelled') return false;
      if (!q) return true;
      return (
        order.number.toLowerCase().includes(q) ||
        order.customerName.toLowerCase().includes(q) ||
        order.customerEmail.toLowerCase().includes(q)
      );
    });
  }, [rows, query, status]);

  function exportCsv() {
    const header = [
      'Order Number',
      'Created At',
      'Status',
      'Fulfillment',
      'Fulfilled At',
      'Customer Name',
      'Customer Email',
      'Customer Phone',
      'Shipping Address',
      'Items',
      'Promo Code',
      'Subtotal',
      'Discount',
      'Shipping',
      'Total',
      'Currency',
      'Tracking Number',
    ];
    const lines = [
      header.map(csvEscape).join(','),
      ...filtered.map(({ order, items }) =>
        [
          order.number,
          order.createdAt,
          order.status,
          order.fulfillment,
          order.fulfilledAt ?? '',
          order.customerName,
          order.customerEmail,
          order.customerPhone ?? '',
          order.shippingAddress ?? '',
          items.map((i) => `${i.productName}${i.variantLabel ? ` (${i.variantLabel})` : ''} x ${i.qty}`).join('; '),
          order.couponCode ?? '',
          (order.subtotalCents / 100).toFixed(2),
          ((order.discountCents ?? 0) / 100).toFixed(2),
          (order.shippingCents / 100).toFixed(2),
          (order.totalCents / 100).toFixed(2),
          order.currency,
          order.trackingNumber ?? '',
        ]
          .map((cell) => csvEscape(String(cell)))
          .join(','),
      ),
    ];
    const blob = new Blob(['\uFEFF' + lines.join('\r\n')], {
      type: 'text/csv;charset=utf-8;',
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `storefront-orders-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  }

  const tabs: Array<{ id: StatusFilter; label: string; count: number }> = [
    { id: 'all', label: 'All', count: counts.all },
    { id: 'pending', label: 'Awaiting payment', count: counts.pending },
    { id: 'to-fulfill', label: 'To fulfill', count: counts.toFulfill },
    { id: 'fulfilled', label: 'Fulfilled', count: counts.fulfilled },
    { id: 'cancelled', label: 'Cancelled', count: counts.cancelled },
  ];

  if (rows.length === 0) {
    return <p className="py-6 text-center text-sm text-muted-foreground">No online orders yet.</p>;
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="scroll-thin flex items-center gap-1.5 overflow-x-auto pb-0.5">
          {tabs.map((tab) => {
            const active = status === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setStatus(tab.id)}
                className={`inline-flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border px-3 text-xs font-medium transition ${
                  active
                    ? 'border-primary bg-primary text-primary-foreground'
                    : 'border-border bg-background text-muted-foreground hover:text-foreground'
                }`}
              >
                <span>{tab.label}</span>
                <span className="tabular-nums opacity-75">{tab.count}</span>
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative flex-1 sm:w-60 sm:flex-initial">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Order #, name, email…"
              className="pl-9 pr-8"
            />
            {query ? (
              <button
                type="button"
                aria-label="Clear order search"
                onClick={() => setQuery('')}
                className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-0.5 text-muted-foreground hover:text-foreground"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            ) : null}
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={exportCsv}
            disabled={filtered.length === 0}
            className="h-10 shrink-0"
          >
            <Download className="h-4 w-4" /> Export CSV
          </Button>
        </div>
      </div>

      {filtered.length === 0 ? (
        <p className="py-6 text-center text-sm text-muted-foreground">
          No orders match that filter.
        </p>
      ) : (
        <ul className="divide-y">
          {filtered.map(({ order, items }) => (
            <li key={order.id}>
              <details className="group rounded-lg border border-transparent px-2 py-3 open:border-border open:bg-muted/20">
                <summary className="flex cursor-pointer list-none flex-wrap items-center justify-between gap-2 [&::-webkit-details-marker]:hidden">
                  <span className="flex min-w-0 flex-wrap items-center gap-2">
                    <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground transition group-open:rotate-90" />
                    <span className="font-medium tabular-nums">{order.number}</span>
                    <Badge
                      variant={
                        order.status === 'paid'
                          ? 'success'
                          : order.status === 'cancelled'
                            ? 'destructive'
                            : 'warning'
                      }
                    >
                      {order.status === 'pending' ? 'Awaiting payment' : order.status}
                    </Badge>
                    {order.fulfilledAt ? <Badge variant="secondary">Fulfilled</Badge> : null}
                    {order.couponCode ? (
                      <Badge variant="outline" className="gap-1 font-mono text-[10px]">
                        <Tag className="h-2.5 w-2.5" /> {order.couponCode}
                      </Badge>
                    ) : null}
                    <span className="text-xs text-muted-foreground">
                      {format(new Date(order.createdAt), 'PPp')} · {order.fulfillment}
                    </span>
                  </span>
                  <span className="ml-6 font-semibold tabular-nums">
                    {formatMoney(order.totalCents, order.currency)}
                  </span>
                </summary>

                <div className="mt-3 space-y-2 pl-3 text-sm sm:pl-6">
                  <div className="break-words text-muted-foreground">
                    {order.customerName} · {order.customerEmail}
                    {order.customerPhone ? ` · ${order.customerPhone}` : ''}
                  </div>
                  <div className="text-xs text-muted-foreground">
                    {items.map((item) => `${item.productName}${item.variantLabel ? ` (${item.variantLabel})` : ''} × ${item.qty}`).join(' · ')}
                  </div>
                  {(order.discountCents ?? 0) > 0 ? (
                    <div className="text-xs text-emerald-700 dark:text-emerald-400">
                      Promo {order.couponCode || 'discount'}: −{formatMoney(order.discountCents ?? 0, order.currency)}
                    </div>
                  ) : null}
                  {order.shippingAddress ? (
                    <div className="text-xs text-muted-foreground">Deliver to: {order.shippingAddress}</div>
                  ) : null}
                  {order.note ? (
                    <div className="text-xs text-muted-foreground">Note: {order.note}</div>
                  ) : null}
                  {order.status === 'pending' && canManage ? (
                    <OrderActions storeId={storeId} orderId={order.id} />
                  ) : null}
                  {order.status === 'paid' && canManage ? (
                    <FulfillmentForm
                      storeId={storeId}
                      orderId={order.id}
                      trackingNumber={order.trackingNumber}
                      trackingUrl={order.trackingUrl}
                      fulfilledAt={order.fulfilledAt}
                    />
                  ) : null}
                  {order.trackingNumber || order.trackingUrl ? (
                    <div className="text-xs text-muted-foreground">
                      Tracking: {order.trackingNumber}{' '}
                      {order.trackingUrl ? (
                        <a className="text-primary underline" href={order.trackingUrl} target="_blank" rel="noreferrer">
                          open tracking
                        </a>
                      ) : null}
                    </div>
                  ) : null}
                  {order.status === 'paid' && order.saleId ? (
                    <Link href={`/sales/${order.saleId}`} className="inline-block text-xs text-primary underline">
                      View recorded sale
                    </Link>
                  ) : null}
                </div>
              </details>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
