'use client';

import * as React from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { FormLabel } from '@/components/ui/label';
import { PackageCheck } from 'lucide-react';
import { fulfillStorefrontOrder } from './actions';

export function FulfillmentForm({
  storeId,
  orderId,
  trackingNumber,
  trackingUrl,
  fulfilledAt,
}: {
  storeId: string;
  orderId: string;
  trackingNumber: string;
  trackingUrl: string;
  fulfilledAt: string | null;
}) {
  const router = useRouter();
  const [number, setNumber] = React.useState(trackingNumber);
  const [url, setUrl] = React.useState(trackingUrl);
  const [busy, setBusy] = React.useState(false);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    const result = await fulfillStorefrontOrder(storeId, orderId, {
      trackingNumber: number,
      trackingUrl: url,
    });
    setBusy(false);
    if ('error' in result) {
      toast.error(result.error);
      return;
    }
    toast.success(fulfilledAt ? 'Tracking updated' : 'Order marked fulfilled');
    router.refresh();
  }

  return (
    <form onSubmit={submit} className="mt-2 grid gap-2 rounded-md border bg-muted/30 p-3 sm:grid-cols-[1fr_1fr_auto]">
      <div>
        <FormLabel>Tracking number</FormLabel>
        <Input value={number} onChange={(event) => setNumber(event.target.value)} maxLength={80} placeholder="Optional" />
      </div>
      <div>
        <FormLabel>Tracking URL</FormLabel>
        <Input
          type="url"
          value={url}
          onChange={(event) => setUrl(event.target.value)}
          maxLength={500}
          placeholder="https://…"
        />
      </div>
      <div className="flex items-end">
        <Button type="submit" size="sm" disabled={busy}>
          <PackageCheck className="h-4 w-4" />
          {busy ? 'Saving…' : fulfilledAt ? 'Update tracking' : 'Mark fulfilled'}
        </Button>
      </div>
    </form>
  );
}
