'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { Ban, Send } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cancelPurchaseOrder, placePurchaseOrder } from './actions';

export function PlaceOrderButton({ storeId, orderId }: { storeId: string; orderId: string }) {
  const router = useRouter();
  const [working, setWorking] = useState(false);

  async function place() {
    setWorking(true);
    const result = await placePurchaseOrder(storeId, orderId);
    setWorking(false);
    if ('error' in result) {
      toast.error(result.error);
      return;
    }
    toast.success('Purchase order placed');
    router.refresh();
  }

  return (
    <Button variant="outline" onClick={place} disabled={working}>
      <Send className="h-4 w-4" /> {working ? 'Placing…' : 'Place order'}
    </Button>
  );
}

export function CancelOrderButton({ storeId, orderId }: { storeId: string; orderId: string }) {
  const router = useRouter();
  const [working, setWorking] = useState(false);

  async function cancel() {
    if (!window.confirm('Cancel this purchase order? This cannot be undone.')) return;
    setWorking(true);
    const result = await cancelPurchaseOrder(storeId, orderId);
    setWorking(false);
    if ('error' in result) {
      toast.error(result.error);
      return;
    }
    toast.success('Purchase order cancelled');
    router.refresh();
  }

  return (
    <Button variant="ghost" onClick={cancel} disabled={working}>
      <Ban className="h-4 w-4" /> {working ? 'Cancelling…' : 'Cancel order'}
    </Button>
  );
}
