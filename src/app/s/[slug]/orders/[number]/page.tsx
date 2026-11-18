import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { format } from 'date-fns';
import { storefrontRepo, storefrontConfig } from '@/lib/db/repositories/storefront.repo';
import { storesRepo } from '@/lib/db/repositories/stores.repo';
import { formatMoney } from '@/lib/utils';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';

export const dynamic = 'force-dynamic';

async function load(slug: string, number: string) {
  const storefront = storefrontRepo.bySlug(slug);
  if (!storefront) return null;
  const order = storefrontRepo.orderByNumber(storefront.id, number);
  if (!order) return null;
  const store = storesRepo.byId(storefront.storeId);
  if (!store) return null;
  return {
    storefront,
    order,
    store,
    items: storefrontRepo.orderItems(order.id),
    config: storefrontConfig(storefront, store.name),
  };
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string; number: string }>;
}): Promise<Metadata> {
  const { slug, number } = await params;
  const data = await load(slug, number);
  return {
    title: data ? `Order ${data.order.number}` : 'Order not found',
    robots: { index: false, follow: false },
  };
}

export default async function StorefrontOrderPage({
  params,
}: {
  params: Promise<{ slug: string; number: string }>;
}) {
  const { slug, number } = await params;
  const data = await load(slug, number);
  if (!data) notFound();
  const { order, store, items, config } = data;

  const statusBadge = order.fulfilledAt ? (
    <Badge variant="secondary">Fulfilled</Badge>
  ) : order.status === 'paid' ? (
    <Badge variant="success">Paid</Badge>
  ) : order.status === 'cancelled' ? (
    <Badge variant="destructive">Cancelled</Badge>
  ) : (
    <Badge variant="warning">Awaiting payment</Badge>
  );

  return (
    <div className="mx-auto max-w-2xl px-4 py-12">
      <div className="mb-6">
        <Link href={`/s/${slug}`} className="text-sm text-slate-500 underline">
          ← Continue shopping
        </Link>
        <div className="mt-3 flex items-center justify-between gap-3">
          <h1 className="text-2xl font-bold">Order {order.number}</h1>
          {statusBadge}
        </div>
        <p className="mt-1 text-sm text-slate-500">
          Placed {format(new Date(order.createdAt), 'PPp')} ·{' '}
          {order.paymentMode === 'online' ? 'Online payment' : 'Pay on delivery / in store'}
        </p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Items</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3 text-sm">
          {items.map((item) => (
            <div key={item.id} className="flex justify-between gap-3">
              <span>
                {item.productName} × {item.qty}
              </span>
              <span>{formatMoney(item.lineTotalCents, order.currency)}</span>
            </div>
          ))}
          <div className="flex justify-between border-t pt-2">
            <span>Subtotal</span>
            <span>{formatMoney(order.subtotalCents, order.currency)}</span>
          </div>
          <div className="flex justify-between">
            <span>Delivery</span>
            <span>{order.shippingCents === 0 ? 'Free' : formatMoney(order.shippingCents, order.currency)}</span>
          </div>
          <div className="flex justify-between border-t pt-2 text-base font-semibold">
            <span>Total</span>
            <span>{formatMoney(order.totalCents, order.currency)}</span>
          </div>
        </CardContent>
      </Card>

      <Card className="mt-4">
        <CardHeader>
          <CardTitle className="text-base">Progress</CardTitle>
        </CardHeader>
        <CardContent>
          <ol className="space-y-2 text-sm">
            <li className="flex items-center gap-2">
              <span className="h-2 w-2 rounded-full bg-emerald-500" /> Order placed ·{' '}
              {format(new Date(order.createdAt), 'PPp')}
            </li>
            {order.paidAt ? (
              <li className="flex items-center gap-2">
                <span className="h-2 w-2 rounded-full bg-emerald-500" /> Payment received ·{' '}
                {format(new Date(order.paidAt), 'PPp')}
              </li>
            ) : null}
            {order.fulfilledAt ? (
              <li className="flex items-center gap-2">
                <span className="h-2 w-2 rounded-full bg-emerald-500" />{' '}
                {order.fulfillment === 'delivery' ? 'Dispatched' : 'Ready for pickup'} ·{' '}
                {format(new Date(order.fulfilledAt), 'PPp')}
              </li>
            ) : null}
            {order.cancelledAt ? (
              <li className="flex items-center gap-2 text-slate-500">
                <span className="h-2 w-2 rounded-full bg-slate-400" /> Cancelled ·{' '}
                {format(new Date(order.cancelledAt), 'PPp')}
              </li>
            ) : null}
          </ol>
          {order.trackingNumber || order.trackingUrl ? (
            <p className="mt-3 text-sm">
              Tracking: {order.trackingNumber}{' '}
              {order.trackingUrl ? (
                <a className="underline" href={order.trackingUrl} target="_blank" rel="noreferrer">
                  follow shipment
                </a>
              ) : null}
            </p>
          ) : null}
        </CardContent>
      </Card>

      <Card className="mt-4">
        <CardHeader>
          <CardTitle className="text-base">Collection / delivery</CardTitle>
        </CardHeader>
        <CardContent className="space-y-1 text-sm">
          <p className="font-medium">{order.customerName}</p>
          <p>{order.customerEmail}</p>
          {order.customerPhone ? <p>{order.customerPhone}</p> : null}
          <p className="capitalize">{order.fulfillment}</p>
          {order.shippingAddress ? <p>{order.shippingAddress}</p> : null}
          {order.note ? <p className="text-slate-500">Note: {order.note}</p> : null}
        </CardContent>
      </Card>

      {order.status === 'pending' && order.paymentUrl ? (
        <a
          href={order.paymentUrl}
          className="mt-6 block rounded-lg bg-slate-900 px-4 py-3 text-center text-sm font-semibold text-white"
        >
          Complete payment
        </a>
      ) : null}

      {order.status === 'pending' && order.paymentMode === 'manual' ? (
        <p className="mt-6 rounded-lg border border-dashed p-4 text-sm text-slate-600">
          The store will contact you to arrange payment. Your order is reserved once confirmed.
        </p>
      ) : null}

      {order.status === 'paid' ? (
        <p className="mt-6 rounded-lg border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-800">
          Payment received — thank you. {config.shipping.note}
        </p>
      ) : null}

      <p className="mt-8 text-center text-xs text-slate-500">
        {config.branding.supportEmail ? (
          <a className="underline" href={`mailto:${config.branding.supportEmail}`}>
            {config.branding.supportEmail}
          </a>
        ) : (
          store.name
        )}
      </p>
      {config.branding.whiteLabel !== 1 ? (
        <p className="mt-2 text-center text-[11px] text-slate-400">Powered by Store Point</p>
      ) : null}
    </div>
  );
}
