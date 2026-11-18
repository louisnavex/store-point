'use client';

import * as React from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { cancelStorefrontOrder, markStorefrontOrderPaid } from './actions';

export function OrderActions({ storeId, orderId }: { storeId: string; orderId: string }) {
  const router = useRouter();
  const [busy, setBusy] = React.useState<'paid' | 'cancel' | null>(null);

  async function markPaid() {
    setBusy('paid');
    const result = await markStorefrontOrderPaid(storeId, orderId);
    setBusy(null);
    if ('error' in result) {
      toast.error(result.error);
      return;
    }
    toast.success('Order paid and recorded as a sale');
    router.refresh();
  }

  async function cancel() {
    setBusy('cancel');
    const result = await cancelStorefrontOrder(storeId, orderId);
    setBusy(null);
    if ('error' in result) {
      toast.error(result.error);
      return;
    }
    toast.success('Order cancelled');
    router.refresh();
  }

  return (
    <div className="flex gap-2">
      <Button size="sm" variant="success" onClick={markPaid} disabled={busy !== null}>
        {busy === 'paid' ? 'Recording…' : 'Mark paid'}
      </Button>
      <Button size="sm" variant="outline" onClick={cancel} disabled={busy !== null}>
        {busy === 'cancel' ? 'Cancelling…' : 'Cancel'}
      </Button>
    </div>
  );
}
