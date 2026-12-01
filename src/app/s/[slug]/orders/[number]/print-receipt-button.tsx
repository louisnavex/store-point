'use client';

import { Printer } from 'lucide-react';

export function PrintReceiptButton({ className = '' }: { className?: string }) {
  return (
    <button
      type="button"
      onClick={() => window.print()}
      className={`no-print inline-flex items-center gap-2 rounded-full border px-4 py-2 text-xs font-semibold transition hover:opacity-85 ${className}`}
    >
      <Printer className="h-3.5 w-3.5" />
      Print receipt
    </button>
  );
}
