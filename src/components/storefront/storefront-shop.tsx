'use client';

import * as React from 'react';
import { formatMoney } from '@/lib/utils';
import type {
  PublicStorefrontProduct,
  StorefrontBranding,
  StorefrontPaymentMode,
  StorefrontShipping,
  StorefrontTheme,
} from '@/lib/types';
import { placeStorefrontOrder } from '@/app/s/[slug]/actions';

interface Props {
  storefrontSlug: string;
  isCustomDomain: boolean;
  storeName: string;
  currency: string;
  products: PublicStorefrontProduct[];
  theme: StorefrontTheme;
  branding: StorefrontBranding;
  shipping: StorefrontShipping;
  accentHsl: string;
  accentFg: string;
  onlinePaymentsConfigured: boolean;
  paymentMode: StorefrontPaymentMode;
  holdMinutes: number;
}

type Cart = Record<string, number>;

const FONT_CLASS: Record<StorefrontTheme['font'], string> = {
  sans: 'font-sans',
  serif: 'font-serif',
  mono: 'font-mono',
};

export function StorefrontShop({
  storefrontSlug,
  isCustomDomain,
  storeName,
  currency,
  products,
  theme,
  branding,
  shipping,
  accentHsl,
  accentFg,
  onlinePaymentsConfigured,
  paymentMode,
  holdMinutes,
}: Props) {
  const [cart, setCart] = React.useState<Cart>({});
  const [cartOpen, setCartOpen] = React.useState(false);
  const [form, setForm] = React.useState({
    customerName: '',
    customerEmail: '',
    customerPhone: '',
    fulfillment: (shipping.pickupEnabled ? 'pickup' : 'delivery') as 'pickup' | 'delivery',
    shippingAddress: '',
    note: '',
  });
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const idempotencyKey = React.useRef<string | null>(null);

  const lines = React.useMemo(
    () =>
      Object.entries(cart)
        .map(([id, qty]) => {
          const product = products.find((p) => p.id === id);
          return product ? { product, qty } : null;
        })
        .filter((line): line is { product: PublicStorefrontProduct; qty: number } => !!line),
    [cart, products],
  );

  const subtotal = lines.reduce((total, line) => total + line.product.priceCents * line.qty, 0);
  const freeOver = shipping.freeDeliveryOverCents;
  const deliveryFee =
    form.fulfillment === 'delivery' && shipping.deliveryEnabled === 1
      ? freeOver > 0 && subtotal >= freeOver
        ? 0
        : shipping.flatRateCents
      : 0;
  const total = subtotal + deliveryFee;
  const itemCount = lines.reduce((total, line) => total + line.qty, 0);

  const wouldExceedStock = lines.some(
    (line) => line.product.trackStock === 1 && line.qty > line.product.availableQty,
  );

  function add(product: PublicStorefrontProduct) {
    setError(null);
    setCart((current) => {
      const next = (current[product.id] ?? 0) + 1;
      if (product.trackStock === 1 && next > product.availableQty) return current;
      if (next > 25) return current;
      return { ...current, [product.id]: next };
    });
  }

  function setQty(productId: string, qty: number) {
    setCart((current) => {
      const next = { ...current };
      if (qty <= 0) delete next[productId];
      else next[productId] = Math.min(qty, 25);
      return next;
    });
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (busy) return;
    if (lines.length === 0) {
      setError('Add at least one product to your cart.');
      return;
    }
    if (!form.customerName.trim() || !form.customerEmail.trim()) {
      setError('Enter your name and email so we can send the order confirmation.');
      return;
    }
    if (form.fulfillment === 'delivery' && form.shippingAddress.trim().length < 6) {
      setError('Add a delivery address.');
      return;
    }
    if (paymentMode === 'online' && !onlinePaymentsConfigured) {
      setError('Online payment is not available right now. Please contact the store.');
      return;
    }

    setBusy(true);
    setError(null);
    idempotencyKey.current ??= crypto.randomUUID();
    try {
      const result = await placeStorefrontOrder(storefrontSlug, {
        ...form,
        lines: lines.map((line) => ({ productId: line.product.id, qty: line.qty })),
        idempotencyKey: idempotencyKey.current,
      });
      if ('error' in result) {
        setError(result.error);
        setBusy(false);
        return;
      }
      window.location.assign(result.paymentUrl ?? result.redirectUrl);
    } catch {
      setError('Something went wrong placing your order. Please try again.');
      setBusy(false);
    }
  }

  const accentStyle = {
    '--store-accent': `hsl(${accentHsl})`,
    '--store-accent-fg': `hsl(${accentFg})`,
  } as React.CSSProperties;

  return (
    <div
      style={accentStyle}
      className={`${FONT_CLASS[theme.font]} min-h-screen ${
        theme.mode === 'dark' ? 'bg-slate-950 text-slate-100' : 'bg-white text-slate-900'
      }`}
    >
      {theme.bannerText ? (
        <div
          className="px-4 py-2 text-center text-sm font-medium"
          style={{ background: 'var(--store-accent)', color: 'var(--store-accent-fg)' }}
        >
          {theme.bannerText}
        </div>
      ) : null}

      <header className="border-b border-slate-200/70 dark:border-slate-800">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-4">
          <div className="flex items-center gap-3">
            {branding.logoDataUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={branding.logoDataUrl} alt={branding.displayName} className="h-11 w-11 rounded-lg object-cover" />
            ) : (
              <span
                className="flex h-11 w-11 items-center justify-center rounded-lg text-lg font-bold"
                style={{ background: 'var(--store-accent)', color: 'var(--store-accent-fg)' }}
              >
                {(branding.displayName || storeName).slice(0, 1).toUpperCase()}
              </span>
            )}
            <div>
              <div className="text-lg font-semibold leading-tight">{branding.displayName || storeName}</div>
              {branding.tagline ? (
                <div className="text-xs text-slate-500 dark:text-slate-400">{branding.tagline}</div>
              ) : null}
            </div>
          </div>
          <button
            type="button"
            onClick={() => setCartOpen((open) => !open)}
            className="rounded-lg px-4 py-2 text-sm font-semibold shadow-sm"
            style={{ background: 'var(--store-accent)', color: 'var(--store-accent-fg)' }}
          >
            Cart · {itemCount}
          </button>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-4 py-10">
        <section className="mb-10">
          <h1 className="max-w-3xl text-3xl font-bold tracking-tight sm:text-4xl">
            {theme.heroHeadline || `Shop ${branding.displayName || storeName}`}
          </h1>
          {theme.heroSubhead ? (
            <p className="mt-3 max-w-2xl text-slate-600 dark:text-slate-300">{theme.heroSubhead}</p>
          ) : null}
          <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
            {shipping.pickupEnabled ? 'Pickup available' : ''}
            {shipping.pickupEnabled && shipping.deliveryEnabled ? ' · ' : ''}
            {shipping.deliveryEnabled
              ? `Delivery ${shipping.flatRateCents > 0 ? formatMoney(shipping.flatRateCents, currency) : 'available'}`
              : ''}
          </p>
        </section>

        {products.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-300 p-10 text-center text-slate-500 dark:border-slate-700 dark:text-slate-400">
            This store has not published any products yet. Please check back soon.
          </div>
        ) : (
          <section
            className={
              theme.layout === 'list'
                ? 'flex flex-col gap-3'
                : 'grid gap-4 sm:grid-cols-2 lg:grid-cols-3'
            }
          >
            {products.map((product) => {
              const soldOut = product.trackStock === 1 && product.availableQty <= 0;
              return (
                <article
                  key={product.id}
                  className="flex flex-col justify-between rounded-xl border border-slate-200 p-4 shadow-sm dark:border-slate-800"
                >
                  <div>
                    {product.images[0] ? (
                      <div className="mb-3 overflow-hidden rounded-lg bg-slate-100 dark:bg-slate-800">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={product.images[0]}
                          alt={product.name}
                          className="aspect-[4/3] w-full object-cover"
                        />
                      </div>
                    ) : null}
                    <div className="mb-2 flex items-start justify-between gap-2">
                      <h2 className="font-semibold leading-snug">{product.name}</h2>
                      <span className="whitespace-nowrap text-sm font-semibold">
                        {formatMoney(product.priceCents, currency)}
                      </span>
                    </div>
                    {product.description ? (
                      <p className="line-clamp-3 text-sm text-slate-600 dark:text-slate-300">
                        {product.description}
                      </p>
                    ) : null}
                    <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
                      {product.trackStock === 1
                        ? soldOut
                          ? 'Out of stock'
                          : `${product.availableQty} available`
                        : 'Service'}
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={soldOut}
                    onClick={() => add(product)}
                    className="mt-4 rounded-lg px-3 py-2 text-sm font-semibold disabled:cursor-not-allowed disabled:opacity-40"
                    style={{ background: 'var(--store-accent)', color: 'var(--store-accent-fg)' }}
                  >
                    {soldOut ? 'Sold out' : 'Add to cart'}
                  </button>
                </article>
              );
            })}
          </section>
        )}
      </main>

      {cartOpen ? (
        <div className="fixed inset-0 z-40 flex justify-end bg-black/40" role="dialog" aria-modal="true">
          <button
            type="button"
            aria-label="Close cart"
            className="absolute inset-0 h-full w-full cursor-default"
            onClick={() => setCartOpen(false)}
          />
          <div className="relative z-10 flex h-full w-full max-w-md flex-col overflow-y-auto bg-white p-5 text-slate-900 shadow-2xl dark:bg-slate-900 dark:text-slate-100">
            <div className="mb-4 flex items-center justify-between">
              <h2 className="text-lg font-semibold">Your cart</h2>
              <button type="button" onClick={() => setCartOpen(false)} className="text-sm underline">
                Close
              </button>
            </div>

            {lines.length === 0 ? (
              <p className="text-sm text-slate-500">Your cart is empty.</p>
            ) : (
              <ul className="mb-4 space-y-3">
                {lines.map((line) => (
                  <li key={line.product.id} className="flex items-center justify-between gap-3 border-b pb-3">
                    <div className="min-w-0">
                      <div className="truncate text-sm font-medium">{line.product.name}</div>
                      <div className="text-xs text-slate-500">
                        {formatMoney(line.product.priceCents, currency)} each
                      </div>
                    </div>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        aria-label={`Decrease ${line.product.name}`}
                        onClick={() => setQty(line.product.id, line.qty - 1)}
                        className="h-7 w-7 rounded border text-sm"
                      >
                        −
                      </button>
                      <span className="w-6 text-center text-sm">{line.qty}</span>
                      <button
                        type="button"
                        aria-label={`Increase ${line.product.name}`}
                        onClick={() => setQty(line.product.id, line.qty + 1)}
                        className="h-7 w-7 rounded border text-sm"
                      >
                        +
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            )}

            <form onSubmit={submit} className="space-y-3">
              <div className="grid gap-2 sm:grid-cols-2">
                <input
                  required
                  placeholder="Full name"
                  value={form.customerName}
                  onChange={(event) => setForm({ ...form, customerName: event.target.value })}
                  className="h-10 rounded-md border px-3 text-sm text-slate-900"
                />
                <input
                  required
                  type="email"
                  placeholder="Email"
                  value={form.customerEmail}
                  onChange={(event) => setForm({ ...form, customerEmail: event.target.value })}
                  className="h-10 rounded-md border px-3 text-sm text-slate-900"
                />
              </div>
              <input
                placeholder="Phone (optional)"
                value={form.customerPhone}
                onChange={(event) => setForm({ ...form, customerPhone: event.target.value })}
                className="h-10 w-full rounded-md border px-3 text-sm text-slate-900"
              />

              <div className="flex gap-2">
                {shipping.pickupEnabled ? (
                  <label className="flex flex-1 items-center gap-2 rounded-md border p-2 text-sm">
                    <input
                      type="radio"
                      name="fulfillment"
                      checked={form.fulfillment === 'pickup'}
                      onChange={() => setForm({ ...form, fulfillment: 'pickup' })}
                    />
                    Pickup
                  </label>
                ) : null}
                {shipping.deliveryEnabled ? (
                  <label className="flex flex-1 items-center gap-2 rounded-md border p-2 text-sm">
                    <input
                      type="radio"
                      name="fulfillment"
                      checked={form.fulfillment === 'delivery'}
                      onChange={() => setForm({ ...form, fulfillment: 'delivery' })}
                    />
                    Delivery
                  </label>
                ) : null}
              </div>

              {form.fulfillment === 'delivery' ? (
                <textarea
                  required
                  placeholder="Delivery address"
                  value={form.shippingAddress}
                  onChange={(event) => setForm({ ...form, shippingAddress: event.target.value })}
                  className="min-h-[70px] w-full rounded-md border px-3 py-2 text-sm text-slate-900"
                />
              ) : null}

              <textarea
                placeholder="Order note (optional)"
                value={form.note}
                onChange={(event) => setForm({ ...form, note: event.target.value })}
                className="min-h-[60px] w-full rounded-md border px-3 py-2 text-sm text-slate-900"
              />

              <dl className="space-y-1 border-t pt-3 text-sm">
                <div className="flex justify-between">
                  <dt>Subtotal</dt>
                  <dd>{formatMoney(subtotal, currency)}</dd>
                </div>
                <div className="flex justify-between">
                  <dt>Delivery</dt>
                  <dd>{deliveryFee === 0 ? 'Free' : formatMoney(deliveryFee, currency)}</dd>
                </div>
                <div className="flex justify-between text-base font-semibold">
                  <dt>Total</dt>
                  <dd>{formatMoney(total, currency)}</dd>
                </div>
              </dl>

              {shipping.note ? (
                <p className="text-xs text-slate-500">{shipping.note}</p>
              ) : null}
              {wouldExceedStock ? (
                <p className="text-xs text-red-600">Some quantities exceed available stock.</p>
              ) : null}
              {error ? <p className="text-sm text-red-600">{error}</p> : null}

              <button
                type="submit"
                disabled={busy || lines.length === 0}
                className="w-full rounded-lg px-4 py-3 text-sm font-semibold disabled:opacity-50"
                style={{ background: 'var(--store-accent)', color: 'var(--store-accent-fg)' }}
              >
                {busy
                  ? 'Placing order…'
                  : paymentMode === 'online'
                    ? 'Continue to secure payment'
                    : 'Place order'}
              </button>
              <p className="text-center text-xs text-slate-500">
                {paymentMode === 'online'
                  ? 'Payments are processed securely by OpenPay.'
                  : 'The store will contact you to arrange payment.'}
              </p>
              <p className="text-center text-xs text-slate-400">
                Items are held for {holdMinutes} minutes while you complete checkout.
              </p>
            </form>
          </div>
        </div>
      ) : null}

      <footer className="mt-16 border-t border-slate-200 px-4 py-8 text-center text-xs text-slate-500 dark:border-slate-800 dark:text-slate-400">
        <p>
          {branding.footerText || `${branding.displayName || storeName} · ${isCustomDomain ? '' : 'Online store'}`}
        </p>
        <p className="mt-2 space-x-2">
          {branding.supportEmail ? <a className="underline" href={`mailto:${branding.supportEmail}`}>{branding.supportEmail}</a> : null}
          {branding.supportPhone ? <span>{branding.supportPhone}</span> : null}
        </p>
        {branding.whiteLabel !== 1 ? (
          <p className="mt-3 text-[11px] text-slate-400">Powered by Store Point</p>
        ) : null}
      </footer>
    </div>
  );
}
