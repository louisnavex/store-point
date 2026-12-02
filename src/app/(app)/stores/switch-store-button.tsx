'use client';

import * as React from 'react';
import { useRouter } from 'next/navigation';
import { ArrowRight } from 'lucide-react';
import { Button, type ButtonProps } from '@/components/ui/button';

export function SwitchStoreButton({
  storeId,
  redirectTo = '/dashboard',
  label = 'Switch to this store',
  variant = 'outline',
  size = 'sm',
  className = 'w-full',
  inlineLink = false,
}: {
  storeId: string;
  redirectTo?: string;
  label?: string;
  variant?: ButtonProps['variant'];
  size?: ButtonProps['size'];
  className?: string;
  inlineLink?: boolean;
}) {
  const router = useRouter();
  const [busy, setBusy] = React.useState(false);

  async function go() {
    if (busy) return;
    setBusy(true);
    try {
      const res = await fetch('/api/stores/switch', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ storeId }),
      });
      if (res.ok) {
        router.push(redirectTo);
        router.refresh();
      }
    } finally {
      setBusy(false);
    }
  }

  if (inlineLink) {
    return (
      <button
        type="button"
        onClick={go}
        disabled={busy}
        className="text-left font-medium text-primary hover:underline disabled:opacity-60"
      >
        {label}
      </button>
    );
  }

  return (
    <Button onClick={go} disabled={busy} variant={variant} size={size} className={className}>
      {busy ? 'Switching…' : label} <ArrowRight className="h-4 w-4" />
    </Button>
  );
}
