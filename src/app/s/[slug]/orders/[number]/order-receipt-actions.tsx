'use client';

import * as React from 'react';
import { useRouter } from 'next/navigation';
import { Check, Copy, RefreshCw, Share2 } from 'lucide-react';

export function OrderReceiptActions({
  orderNumber,
  showRefresh,
  buttonClass = '',
}: {
  orderNumber: string;
  showRefresh: boolean;
  buttonClass?: string;
}) {
  const router = useRouter();
  const [copied, setCopied] = React.useState<'number' | 'link' | null>(null);
  const [refreshing, setRefreshing] = React.useState(false);

  async function copyOrderNumber() {
    try {
      await navigator.clipboard.writeText(orderNumber);
      setCopied('number');
      window.setTimeout(() => setCopied(null), 2000);
    } catch {
      // Clipboard unavailable in insecure/blocked contexts.
    }
  }

  async function shareOrCopyLink() {
    const url = window.location.href;
    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
      try {
        await navigator.share({ title: `Order ${orderNumber}`, url });
        return;
      } catch {
        // User cancelled or share unavailable; fall back to copying link.
      }
    }
    try {
      await navigator.clipboard.writeText(url);
      setCopied('link');
      window.setTimeout(() => setCopied(null), 2000);
    } catch {
      // Ignore clipboard failure.
    }
  }

  function refresh() {
    setRefreshing(true);
    router.refresh();
    window.setTimeout(() => setRefreshing(false), 600);
  }

  return (
    <div className="no-print flex flex-wrap items-center gap-2">
      <button
        type="button"
        onClick={copyOrderNumber}
        className={`inline-flex min-h-[40px] items-center gap-1.5 rounded-full border px-3.5 py-2 text-xs font-semibold transition hover:opacity-85 ${buttonClass}`}
      >
        {copied === 'number' ? <Check className="h-3.5 w-3.5 text-emerald-500" /> : <Copy className="h-3.5 w-3.5" />}
        {copied === 'number' ? 'Copied #' : 'Copy #'}
      </button>
      <button
        type="button"
        onClick={shareOrCopyLink}
        className={`inline-flex min-h-[40px] items-center gap-1.5 rounded-full border px-3.5 py-2 text-xs font-semibold transition hover:opacity-85 ${buttonClass}`}
      >
        {copied === 'link' ? <Check className="h-3.5 w-3.5 text-emerald-500" /> : <Share2 className="h-3.5 w-3.5" />}
        {copied === 'link' ? 'Link copied' : 'Share'}
      </button>
      {showRefresh ? (
        <button
          type="button"
          onClick={refresh}
          className={`inline-flex min-h-[40px] items-center gap-1.5 rounded-full border px-3.5 py-2 text-xs font-semibold transition hover:opacity-85 ${buttonClass}`}
        >
          <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      ) : null}
    </div>
  );
}
