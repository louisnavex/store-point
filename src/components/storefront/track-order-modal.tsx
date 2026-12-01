'use client';

import * as React from 'react';
import { ArrowRight, PackageSearch, X } from 'lucide-react';
import { lookupStorefrontOrder } from '@/app/s/[slug]/actions';

export function TrackOrderModal({
  storefrontSlug,
  isDark,
  onClose,
}: {
  storefrontSlug: string;
  isDark: boolean;
  onClose: () => void;
}) {
  const [orderNumber, setOrderNumber] = React.useState('');
  const [email, setEmail] = React.useState('');
  const [recentOrder, setRecentOrder] = React.useState<{ orderNumber: string; email: string } | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    try {
      const raw = window.localStorage.getItem(`storepoint-last-order:${storefrontSlug}`);
      if (raw) {
        const parsed = JSON.parse(raw) as { orderNumber?: unknown; email?: unknown };
        if (typeof parsed.orderNumber === 'string' && typeof parsed.email === 'string') {
          setRecentOrder({ orderNumber: parsed.orderNumber, email: parsed.email });
        }
      }
    } catch {
      // Ignore storage access errors in private mode.
    }
  }, [storefrontSlug]);

  React.useEffect(() => {
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = previous;
      window.removeEventListener('keydown', onKey);
    };
  }, [onClose]);

  async function lookup(targetNumber: string, targetEmail: string) {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const result = await lookupStorefrontOrder(storefrontSlug, targetNumber, targetEmail);
      if ('error' in result) {
        setError(result.error);
        setBusy(false);
        return;
      }
      window.location.assign(result.redirectUrl);
    } catch {
      setError('Could not look up that order right now.');
      setBusy(false);
    }
  }

  async function onSubmit(event: React.FormEvent) {
    event.preventDefault();
    await lookup(orderNumber, email);
  }

  const muted = isDark ? 'text-slate-400' : 'text-slate-500';
  const border = isDark ? 'border-white/10' : 'border-slate-200';
  const surface = isDark ? 'bg-[#0b101a] text-slate-100' : 'bg-white text-slate-900';
  const fieldClass = `h-11 w-full rounded-xl border px-3.5 text-base sm:text-sm outline-none transition focus:border-[var(--store-accent)] focus:ring-4 focus:ring-[var(--store-accent-soft)] ${
    isDark
      ? 'border-white/10 bg-white/5 text-slate-100 placeholder:text-slate-500'
      : 'border-slate-200 bg-white text-slate-900 placeholder:text-slate-400'
  }`;

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center p-0 sm:items-center sm:p-4">
      <button
        type="button"
        aria-label="Close order tracker"
        onClick={onClose}
        className="absolute inset-0 h-full w-full cursor-default bg-slate-950/60 backdrop-blur-sm"
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="track-order-title"
        className={`relative z-10 max-h-[92dvh] w-full max-w-md overflow-y-auto rounded-t-3xl border p-5 pb-[max(1.5rem,env(safe-area-inset-bottom))] shadow-2xl sm:rounded-3xl sm:p-6 ${border} ${surface}`}
      >
        <div className="mb-3 flex justify-center sm:hidden" aria-hidden="true">
          <span className={`h-1 w-10 rounded-full ${isDark ? 'bg-white/20' : 'bg-slate-300'}`} />
        </div>

        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <span
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl"
              style={{ background: 'var(--store-accent-soft)', color: 'var(--store-accent)' }}
            >
              <PackageSearch className="h-5 w-5" />
            </span>
            <div>
              <h2 id="track-order-title" className="text-base font-semibold">
                Track your order
              </h2>
              <p className={`text-xs ${muted}`}>
                Check live payment, dispatch, and shipment details.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full transition sm:h-9 sm:w-9 ${
              isDark ? 'hover:bg-white/10' : 'hover:bg-slate-100'
            }`}
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {recentOrder ? (
          <div
            className={`mt-4 flex items-center justify-between gap-3 rounded-2xl border p-3 text-xs ${
              isDark ? 'border-white/10 bg-white/[0.04]' : 'border-slate-200 bg-slate-50'
            }`}
          >
            <div className="min-w-0">
              <p className={`text-[11px] font-medium ${muted}`}>Recent order on this device</p>
              <p className="truncate font-mono font-semibold">{recentOrder.orderNumber}</p>
            </div>
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                setOrderNumber(recentOrder.orderNumber);
                setEmail(recentOrder.email);
                void lookup(recentOrder.orderNumber, recentOrder.email);
              }}
              className="inline-flex h-9 shrink-0 items-center gap-1 rounded-full px-3.5 text-xs font-semibold transition hover:opacity-90 disabled:opacity-50"
              style={{ background: 'var(--store-accent)', color: 'var(--store-accent-fg)' }}
            >
              Open receipt <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>
        ) : null}

        <form onSubmit={onSubmit} className="mt-5 space-y-4">
          <div>
            <label htmlFor="track-order-number" className={`mb-1 block text-xs font-medium ${muted}`}>
              Order number
            </label>
            <input
              id="track-order-number"
              required
              value={orderNumber}
              onChange={(event) => setOrderNumber(event.target.value)}
              placeholder="e.g. SO-20261201-ABCD"
              className={`${fieldClass} font-mono uppercase`}
            />
          </div>
          <div>
            <label htmlFor="track-order-email" className={`mb-1 block text-xs font-medium ${muted}`}>
              Checkout email
            </label>
            <input
              id="track-order-email"
              required
              type="email"
              inputMode="email"
              autoComplete="email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              placeholder="you@example.com"
              className={fieldClass}
            />
          </div>

          {error ? (
            <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-700">
              {error}
            </p>
          ) : null}

          <button
            type="submit"
            disabled={busy}
            className="flex h-11 w-full items-center justify-center gap-2 rounded-full text-sm font-semibold transition hover:opacity-90 disabled:opacity-50"
            style={{ background: 'var(--store-accent)', color: 'var(--store-accent-fg)' }}
          >
            {busy ? 'Looking up…' : 'View order status'} <ArrowRight className="h-4 w-4" />
          </button>
        </form>
      </div>
    </div>
  );
}
