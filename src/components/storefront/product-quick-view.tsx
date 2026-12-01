'use client';

import * as React from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Heart,
  Minus,
  Plus,
  ShieldCheck,
  ShoppingBag,
  Truck,
  X,
} from 'lucide-react';
import { formatMoney } from '@/lib/utils';
import type { PublicStorefrontProduct } from '@/lib/types';

export function ProductQuickViewModal({
  product,
  related,
  currency,
  isDark,
  inCartQty,
  wishlisted,
  onToggleWishlist,
  onAddQty,
  onBuyNow,
  onSelectCategory,
  onSelectRelated,
  onClose,
}: {
  product: PublicStorefrontProduct;
  related: PublicStorefrontProduct[];
  currency: string;
  isDark: boolean;
  inCartQty: number;
  wishlisted: boolean;
  onToggleWishlist: (productId: string) => void;
  onAddQty: (product: PublicStorefrontProduct, qty: number) => void;
  onBuyNow: (product: PublicStorefrontProduct, qty: number) => void;
  onSelectCategory: (categoryId: string) => void;
  onSelectRelated: (product: PublicStorefrontProduct) => void;
  onClose: () => void;
}) {
  const [imageIndex, setImageIndex] = React.useState(0);
  const [qty, setQty] = React.useState(1);

  React.useEffect(() => {
    setImageIndex(0);
    setQty(1);
  }, [product.id]);

  React.useEffect(() => {
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
      else if (event.key === 'ArrowRight' && product.images.length > 1) {
        setImageIndex((i) => (i + 1) % product.images.length);
      } else if (event.key === 'ArrowLeft' && product.images.length > 1) {
        setImageIndex((i) => (i - 1 + product.images.length) % product.images.length);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = previous;
      window.removeEventListener('keydown', onKey);
    };
  }, [onClose, product.images.length]);

  const soldOut = product.trackStock === 1 && product.availableQty <= 0;
  const maxAddable =
    product.trackStock === 1
      ? Math.max(0, Math.min(25, product.availableQty) - inCartQty)
      : Math.max(0, 25 - inCartQty);
  const hasCompareAt =
    product.compareAtPriceCents !== null && product.compareAtPriceCents > product.priceCents;
  const pctOff = hasCompareAt
    ? Math.round(
        ((product.compareAtPriceCents! - product.priceCents) / product.compareAtPriceCents!) * 100,
      )
    : 0;

  const muted = isDark ? 'text-slate-400' : 'text-slate-500';
  const border = isDark ? 'border-white/10' : 'border-slate-200';
  const modalSurface = isDark ? 'bg-[#0b101a] text-slate-100' : 'bg-white text-slate-900';

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6">
      <button
        type="button"
        aria-label="Close product preview"
        onClick={onClose}
        className="absolute inset-0 h-full w-full cursor-default bg-slate-950/60 backdrop-blur-sm"
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="quick-view-title"
        className={`relative z-10 flex max-h-[92vh] w-full max-w-4xl flex-col overflow-hidden rounded-3xl border shadow-2xl ${border} ${modalSurface}`}
      >
        <button
          type="button"
          onClick={onClose}
          aria-label="Close modal"
          className={`absolute right-4 top-4 z-20 flex h-9 w-9 items-center justify-center rounded-full border transition ${border} ${
            isDark ? 'bg-slate-900/80 hover:bg-slate-800' : 'bg-white/90 hover:bg-slate-100'
          }`}
        >
          <X className="h-4 w-4" />
        </button>

        <div className="overflow-y-auto scroll-thin p-5 sm:p-7">
          <div className="grid gap-6 md:grid-cols-[1.05fr_0.95fr]">
            <div className="space-y-3">
              <div
                className={`relative aspect-[4/3] overflow-hidden rounded-2xl border ${border}`}
                style={
                  !product.images[imageIndex] ? { background: 'var(--store-accent-soft)' } : undefined
                }
              >
                {product.images[imageIndex] ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={product.images[imageIndex]}
                    alt={product.name}
                    referrerPolicy="no-referrer"
                    className="h-full w-full object-cover"
                  />
                ) : (
                  <div className="flex h-full w-full items-center justify-center">
                    <span
                      className="text-6xl font-semibold opacity-70"
                      style={{ color: 'var(--store-accent)' }}
                    >
                      {(product.name.trim()[0] ?? '?').toUpperCase()}
                    </span>
                  </div>
                )}

                {product.images.length > 1 ? (
                  <>
                    <button
                      type="button"
                      aria-label="Previous image"
                      onClick={() =>
                        setImageIndex((i) => (i - 1 + product.images.length) % product.images.length)
                      }
                      className="absolute left-3 top-1/2 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-full bg-slate-950/60 text-white backdrop-blur transition hover:bg-slate-950/80"
                    >
                      <ChevronLeft className="h-4 w-4" />
                    </button>
                    <button
                      type="button"
                      aria-label="Next image"
                      onClick={() => setImageIndex((i) => (i + 1) % product.images.length)}
                      className="absolute right-3 top-1/2 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-full bg-slate-950/60 text-white backdrop-blur transition hover:bg-slate-950/80"
                    >
                      <ChevronRight className="h-4 w-4" />
                    </button>
                  </>
                ) : null}
              </div>

              {product.images.length > 1 ? (
                <div className="flex flex-wrap gap-2">
                  {product.images.map((src, idx) => (
                    <button
                      key={`${idx}-${src.slice(-12)}`}
                      type="button"
                      onClick={() => setImageIndex(idx)}
                      className={`relative h-16 w-16 overflow-hidden rounded-xl border-2 transition ${
                        imageIndex === idx
                          ? 'border-[var(--store-accent)]'
                          : `${border} opacity-75 hover:opacity-100`
                      }`}
                    >
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={src} alt="" referrerPolicy="no-referrer" className="h-full w-full object-cover" />
                    </button>
                  ))}
                </div>
              ) : null}
            </div>

            <div className="flex flex-col">
              <div className="flex flex-wrap items-center gap-2 pr-10 text-xs">
                {product.categoryId && product.categoryName ? (
                  <button
                    type="button"
                    onClick={() => {
                      onSelectCategory(product.categoryId!);
                      onClose();
                    }}
                    className="rounded-full px-2.5 py-0.5 font-semibold transition hover:opacity-80"
                    style={{ background: 'var(--store-accent-soft)', color: 'var(--store-accent)' }}
                  >
                    {product.categoryName}
                  </button>
                ) : null}
                <span className={`font-mono ${muted}`}>SKU {product.sku}</span>
              </div>

              <h2 id="quick-view-title" className="mt-2.5 text-2xl font-semibold tracking-tight sm:text-3xl">
                {product.name}
              </h2>

              <div className="mt-3 flex flex-wrap items-baseline gap-2.5">
                <span className="text-2xl font-bold tracking-tight tabular-nums">
                  {formatMoney(product.priceCents, currency)}
                </span>
                {hasCompareAt ? (
                  <>
                    <span className={`text-sm line-through tabular-nums ${muted}`}>
                      {formatMoney(product.compareAtPriceCents!, currency)}
                    </span>
                    <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-xs font-semibold text-emerald-600 dark:text-emerald-400">
                      Save {pctOff}%
                    </span>
                  </>
                ) : null}
              </div>

              <p className={`mt-2 text-xs font-medium ${soldOut ? 'text-rose-500' : muted}`}>
                {product.trackStock === 0
                  ? 'Available on demand'
                  : soldOut
                    ? 'Currently out of stock'
                    : `${product.availableQty} available in stock`}
                {inCartQty > 0 ? ` · ${inCartQty} already in cart` : ''}
              </p>

              {product.description ? (
                <p className={`mt-4 text-sm leading-relaxed ${muted}`}>{product.description}</p>
              ) : null}

              <div className={`mt-6 space-y-3 border-t pt-5 ${border}`}>
                {!soldOut && maxAddable > 0 ? (
                  <div className="flex flex-wrap items-center gap-2.5">
                    <div className={`flex h-11 items-center gap-1 rounded-full border px-1.5 ${border}`}>
                      <button
                        type="button"
                        aria-label="Decrease quantity"
                        onClick={() => setQty((q) => Math.max(1, q - 1))}
                        className="flex h-8 w-8 items-center justify-center rounded-full hover:bg-black/5"
                      >
                        <Minus className="h-3.5 w-3.5" />
                      </button>
                      <span className="w-8 text-center text-sm font-semibold tabular-nums">{qty}</span>
                      <button
                        type="button"
                        aria-label="Increase quantity"
                        onClick={() => setQty((q) => Math.min(maxAddable, q + 1))}
                        disabled={qty >= maxAddable}
                        className="flex h-8 w-8 items-center justify-center rounded-full hover:bg-black/5 disabled:opacity-40"
                      >
                        <Plus className="h-3.5 w-3.5" />
                      </button>
                    </div>

                    <button
                      type="button"
                      onClick={() => {
                        onAddQty(product, qty);
                        onClose();
                      }}
                      className="flex h-11 flex-1 items-center justify-center gap-2 rounded-full px-5 text-sm font-semibold transition hover:opacity-90"
                      style={{ background: 'var(--store-accent)', color: 'var(--store-accent-fg)' }}
                    >
                      <ShoppingBag className="h-4 w-4" />
                      Add to cart
                    </button>

                    <button
                      type="button"
                      onClick={() => onBuyNow(product, qty)}
                      className={`h-11 rounded-full border px-4 text-sm font-semibold transition ${border} ${
                        isDark ? 'hover:bg-white/10' : 'hover:bg-slate-100'
                      }`}
                    >
                      Buy now
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    disabled
                    className={`flex h-11 w-full items-center justify-center rounded-full border text-sm font-semibold ${border} ${muted}`}
                  >
                    {soldOut ? 'Sold out' : 'Maximum cart quantity reached'}
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => onToggleWishlist(product.id)}
                  className={`inline-flex items-center gap-2 text-xs font-medium ${muted} transition hover:text-current`}
                >
                  <Heart
                    className={`h-4 w-4 ${wishlisted ? 'fill-rose-500 text-rose-500' : ''}`}
                  />
                  {wishlisted ? 'Saved in wishlist' : 'Save to wishlist'}
                </button>
              </div>

              <div className={`mt-6 flex flex-wrap gap-4 border-t pt-4 text-xs ${border} ${muted}`}>
                <span className="inline-flex items-center gap-1.5">
                  <ShieldCheck className="h-3.5 w-3.5" /> Live inventory check
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <Truck className="h-3.5 w-3.5" /> Pickup or delivery at checkout
                </span>
              </div>
            </div>
          </div>

          {related.length > 0 ? (
            <div className={`mt-7 border-t pt-5 ${border}`}>
              <p className={`text-[11px] font-bold uppercase tracking-[0.16em] ${muted}`}>
                You may also like
              </p>
              <div className="mt-3 grid gap-3 sm:grid-cols-3">
                {related.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => onSelectRelated(item)}
                    className={`flex items-center gap-3 rounded-xl border p-2.5 text-left transition hover:border-[var(--store-accent)] ${border}`}
                  >
                    <div
                      className="h-12 w-12 shrink-0 overflow-hidden rounded-lg"
                      style={!item.images[0] ? { background: 'var(--store-accent-soft)' } : undefined}
                    >
                      {item.images[0] ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={item.images[0]}
                          alt=""
                          referrerPolicy="no-referrer"
                          className="h-full w-full object-cover"
                        />
                      ) : (
                        <span
                          className="flex h-full w-full items-center justify-center text-base font-semibold"
                          style={{ color: 'var(--store-accent)' }}
                        >
                          {(item.name.trim()[0] ?? '?').toUpperCase()}
                        </span>
                      )}
                    </div>
                    <div className="min-w-0">
                      <p className="truncate text-sm font-semibold">{item.name}</p>
                      <p className={`text-xs tabular-nums ${muted}`}>
                        {formatMoney(item.priceCents, currency)}
                      </p>
                    </div>
                  </button>
                ))}
              </div>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
