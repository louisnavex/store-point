import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { format } from 'date-fns';
import { Check, ExternalLink, Package, ShieldCheck, Truck, XCircle } from 'lucide-react';
import { storefrontRepo, storefrontConfig } from '@/lib/db/repositories/storefront.repo';
import { storesRepo } from '@/lib/db/repositories/stores.repo';
import { hexToHSL, fgForHSL } from '@/lib/brand';
import { formatMoney } from '@/lib/utils';
import { PrintReceiptButton } from './print-receipt-button';
import { OrderReceiptActions } from './order-receipt-actions';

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

  const isDark = config.theme.mode === 'dark';
  const accentHsl = hexToHSL(config.theme.accent || '#0ea5e9');
  const accentFg = fgForHSL(accentHsl);
  const accentStyle = {
    '--store-accent': `hsl(${accentHsl})`,
    '--store-accent-fg': `hsl(${accentFg})`,
    '--store-accent-soft': `hsl(${accentHsl} / 0.12)`,
  } as React.CSSProperties;

  const surface = isDark ? 'border-white/10 bg-white/[0.04]' : 'border-slate-200 bg-white';
  const muted = isDark ? 'text-slate-400' : 'text-slate-500';
  const discountCents = order.discountCents ?? 0;

  const statusText = order.fulfilledAt
    ? order.fulfillment === 'delivery'
      ? 'Dispatched'
      : 'Ready for pickup'
    : order.status === 'paid'
      ? 'Paid'
      : order.status === 'cancelled'
        ? 'Cancelled'
        : 'Awaiting payment';

  const statusClass = order.fulfilledAt
    ? isDark
      ? 'bg-sky-500/20 text-sky-300'
      : 'bg-sky-50 text-sky-800 border-sky-200'
    : order.status === 'paid'
      ? isDark
        ? 'bg-emerald-500/20 text-emerald-300'
        : 'bg-emerald-50 text-emerald-800 border-emerald-200'
      : order.status === 'cancelled'
        ? isDark
          ? 'bg-rose-500/20 text-rose-300'
          : 'bg-rose-50 text-rose-700 border-rose-200'
        : isDark
          ? 'bg-amber-500/20 text-amber-300'
          : 'bg-amber-50 text-amber-800 border-amber-200';

  const steps = [
    {
      label: 'Order placed',
      time: order.createdAt,
      done: true,
    },
    {
      label: 'Payment confirmed',
      time: order.paidAt,
      done: !!order.paidAt,
    },
    {
      label: order.fulfillment === 'delivery' ? 'Dispatched' : 'Ready for pickup',
      time: order.fulfilledAt,
      done: !!order.fulfilledAt,
    },
  ];

  const actionBtnClass = isDark
    ? 'border-white/15 bg-white/5 text-slate-200'
    : 'border-slate-200 bg-white text-slate-700';

  return (
    <div
      style={accentStyle}
      className={`min-h-screen ${isDark ? 'bg-[#080b12] text-slate-100' : 'bg-[#f6f7fb] text-slate-900'}`}
    >
      <div className="mx-auto max-w-2xl px-3.5 py-7 pb-[max(2.5rem,env(safe-area-inset-bottom))] sm:px-4 sm:py-14">
        <div className="mb-5 flex flex-wrap items-center justify-between gap-3 sm:mb-6">
          <Link
            href={`/s/${slug}`}
            className={`no-print inline-flex min-h-[40px] items-center gap-2 text-sm font-medium transition hover:opacity-80 ${muted}`}
          >
            {config.branding.logoDataUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={config.branding.logoDataUrl}
                alt=""
                referrerPolicy="no-referrer"
                className="h-7 w-7 rounded-lg object-cover ring-1 ring-black/10"
              />
            ) : null}
            <span>← Back to {config.branding.displayName || store.name}</span>
          </Link>
          <div className="flex flex-wrap items-center gap-2">
            <OrderReceiptActions
              orderNumber={order.number}
              showRefresh={order.status !== 'cancelled' && !order.fulfilledAt}
              buttonClass={actionBtnClass}
            />
            <PrintReceiptButton className={`min-h-[40px] ${actionBtnClass}`} />
          </div>
        </div>

        <div className={`rounded-2xl border p-4 sm:p-6 ${surface}`}>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <p className={`text-xs font-semibold uppercase tracking-wider ${muted}`}>Order receipt</p>
              <h1 className="mt-1 break-all text-xl font-bold tracking-tight tabular-nums sm:text-2xl">
                {order.number}
              </h1>
              <p className={`mt-1 text-xs sm:text-sm ${muted}`}>
                Placed {format(new Date(order.createdAt), 'PPp')} ·{' '}
                {order.paymentMode === 'online' ? 'Online payment' : 'Pay on delivery / in store'}
              </p>
            </div>
            <span className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-semibold ${statusClass}`}>
              {order.status === 'cancelled' ? (
                <XCircle className="h-3.5 w-3.5" />
              ) : order.fulfilledAt ? (
                <Truck className="h-3.5 w-3.5" />
              ) : order.status === 'paid' ? (
                <Check className="h-3.5 w-3.5" />
              ) : (
                <Package className="h-3.5 w-3.5" />
              )}
              {statusText}
            </span>
          </div>

          {order.status !== 'cancelled' ? (
            <div className={`mt-5 grid gap-3 border-t pt-5 sm:mt-6 sm:grid-cols-3 ${isDark ? 'border-white/10' : 'border-slate-200'}`}>
              {steps.map((step, index) => (
                <div key={step.label} className="flex items-start gap-2.5">
                  <span
                    className={`mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-bold ${
                      step.done
                        ? ''
                        : isDark
                          ? 'bg-white/10 text-slate-400'
                          : 'bg-slate-100 text-slate-400'
                    }`}
                    style={
                      step.done
                        ? { background: 'var(--store-accent)', color: 'var(--store-accent-fg)' }
                        : undefined
                    }
                  >
                    {step.done ? <Check className="h-3.5 w-3.5" /> : index + 1}
                  </span>
                  <div className="min-w-0">
                    <p className={`text-xs font-semibold ${step.done ? '' : muted}`}>{step.label}</p>
                    <p className={`text-[11px] ${muted}`}>
                      {step.time ? format(new Date(step.time), 'PP p') : 'Pending'}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <p className={`mt-4 rounded-xl border p-3 text-sm ${isDark ? 'border-rose-500/30 bg-rose-500/10 text-rose-200' : 'border-rose-200 bg-rose-50 text-rose-800'}`}>
              Cancelled {order.cancelledAt ? format(new Date(order.cancelledAt), 'PPp') : ''}.
            </p>
          )}
        </div>

        <div className={`mt-4 rounded-2xl border p-4 sm:p-6 ${surface}`}>
          <h2 className="text-sm font-semibold uppercase tracking-wider">Items</h2>
          <div className="mt-4 space-y-3 text-sm">
            {items.map((item) => (
              <div key={item.id} className="flex items-baseline justify-between gap-3">
                <span className="min-w-0">
                  <span className="font-medium">{item.productName}</span>{' '}
                  <span className={muted}>× {item.qty}</span>
                  <span className={`ml-2 text-xs ${muted}`}>({item.productSku})</span>
                </span>
                <span className="shrink-0 font-medium tabular-nums">
                  {formatMoney(item.lineTotalCents, order.currency)}
                </span>
              </div>
            ))}
            <div className={`space-y-1.5 border-t pt-3 ${isDark ? 'border-white/10' : 'border-slate-200'}`}>
              <div className="flex justify-between">
                <span className={muted}>Subtotal</span>
                <span className="tabular-nums">{formatMoney(order.subtotalCents, order.currency)}</span>
              </div>
              {discountCents > 0 ? (
                <div className="flex justify-between text-emerald-600 dark:text-emerald-400">
                  <span>Promo {order.couponCode ? `(${order.couponCode})` : 'discount'}</span>
                  <span className="tabular-nums">−{formatMoney(discountCents, order.currency)}</span>
                </div>
              ) : null}
              <div className="flex justify-between">
                <span className={muted}>{order.fulfillment === 'pickup' ? 'Pickup' : 'Delivery'}</span>
                <span className="tabular-nums">
                  {order.shippingCents === 0 ? 'Free' : formatMoney(order.shippingCents, order.currency)}
                </span>
              </div>
              <div className={`flex justify-between border-t pt-2.5 text-base font-semibold ${isDark ? 'border-white/10' : 'border-slate-200'}`}>
                <span>Total</span>
                <span className="tabular-nums">{formatMoney(order.totalCents, order.currency)}</span>
              </div>
            </div>
          </div>
        </div>

        {order.trackingNumber || order.trackingUrl ? (
          <div className={`mt-4 rounded-2xl border p-4 sm:p-6 ${surface}`}>
            <h2 className="text-sm font-semibold uppercase tracking-wider">Shipment tracking</h2>
            <div className="mt-3 flex flex-wrap items-center justify-between gap-3 text-sm">
              <div className="min-w-0">
                <p className={`text-xs ${muted}`}>Tracking reference</p>
                <p className="break-all font-mono font-semibold">{order.trackingNumber || 'Available via link'}</p>
              </div>
              {order.trackingUrl ? (
                <a
                  href={order.trackingUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex min-h-[40px] items-center gap-1.5 rounded-full px-4 py-2 text-xs font-semibold transition hover:opacity-90"
                  style={{ background: 'var(--store-accent)', color: 'var(--store-accent-fg)' }}
                >
                  Track shipment <ExternalLink className="h-3.5 w-3.5" />
                </a>
              ) : null}
            </div>
          </div>
        ) : null}

        <div className={`mt-4 rounded-2xl border p-4 sm:p-6 ${surface}`}>
          <h2 className="text-sm font-semibold uppercase tracking-wider">Customer &amp; fulfilment</h2>
          <div className="mt-3 space-y-1 text-sm">
            <p className="font-medium">{order.customerName}</p>
            <p className={`break-all ${muted}`}>{order.customerEmail}</p>
            {order.customerPhone ? <p className={muted}>{order.customerPhone}</p> : null}
            <p className="pt-1 capitalize">{order.fulfillment}</p>
            {order.shippingAddress ? <p className={`break-words ${muted}`}>{order.shippingAddress}</p> : null}
            {order.note ? <p className={`break-words pt-1 ${muted}`}>Note: {order.note}</p> : null}
          </div>
        </div>

        {order.status === 'pending' && order.paymentUrl ? (
          <a
            href={order.paymentUrl}
            className="no-print mt-6 flex h-12 items-center justify-center gap-2 rounded-full text-sm font-semibold transition hover:opacity-90"
            style={{ background: 'var(--store-accent)', color: 'var(--store-accent-fg)' }}
          >
            <ShieldCheck className="h-4 w-4" /> Complete payment
          </a>
        ) : null}

        {order.status === 'pending' && order.paymentMode === 'manual' ? (
          <p className={`mt-6 rounded-2xl border border-dashed p-4 text-sm ${isDark ? 'border-white/20 text-slate-300' : 'border-slate-300 text-slate-600'}`}>
            The store will contact you to arrange payment. Your order is confirmed once payment is recorded.
          </p>
        ) : null}

        {order.status === 'paid' ? (
          <p className={`mt-6 rounded-2xl border p-4 text-sm ${isDark ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-200' : 'border-emerald-200 bg-emerald-50 text-emerald-800'}`}>
            Payment received — thank you for your order. {config.shipping.note}
          </p>
        ) : null}

        <div className={`mt-8 text-center text-xs ${muted}`}>
          {config.branding.supportEmail ? (
            <a className="underline" href={`mailto:${config.branding.supportEmail}`}>
              {config.branding.supportEmail}
            </a>
          ) : (
            store.name
          )}
          {config.branding.whiteLabel !== 1 ? (
            <p className="mt-2 text-[11px] opacity-70">Powered by Store Point</p>
          ) : null}
        </div>
      </div>
    </div>
  );
}
