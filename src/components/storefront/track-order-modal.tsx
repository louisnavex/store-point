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
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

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

  async function onSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const result = await lookupStorefrontOrder(storefrontSlug, orderNumber, email);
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

  const muted = isDark ? 'text-slate-400' : 'text-slate-500';
  const border = isDark ? 'border-white/10' : 'border-slate-200';
  const surface = isDark ? 'bg-[#0b101a] text-slate-100' : 'bg-white text-slate-900';
  const fieldClass = `h-11 w-full rounded-xl border px-3.5 text-sm outline-none transition focus:border-[var(--store-accent)] focus:ring-4 focus:ring-[var(--store-accent-soft)] ${
    isDark
      ? 'border-white/10 bg-white/5 text-slate-100 placeholder:text-slate-500'
      : 'border-slate-200 bg-white text-slate-900 placeholder:text-slate-400'
  }`;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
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
        className={`relative z-10 w-full max-w-md rounded-3xl border p-6 shadow-2xl ${border} ${surface}`}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <span
              className="flex h-10 w-10 items-center justify-center rounded-xl"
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
            className={`flex h-8 w-8 items-center justify-center rounded-full transition ${
              isDark ? 'hover:bg-white/10' : 'hover:bg-slate-100'
            }`}
          >
            <X className="h-4 w-4" />
          </button>
        </div>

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
              placeholder="e.g. ORD-20261201-ABCD"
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
