'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { Ban, Send } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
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
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [working, setWorking] = useState(false);

  async function cancel() {
    setWorking(true);
    const result = await cancelPurchaseOrder(storeId, orderId);
    setWorking(false);
    if ('error' in result) {
      toast.error(result.error);
      return;
    }
    setConfirmOpen(false);
    toast.success('Purchase order cancelled');
    router.refresh();
  }

  return (
    <>
      <Button variant="ghost" onClick={() => setConfirmOpen(true)} disabled={working}>
        <Ban className="h-4 w-4" /> {working ? 'Cancelling…' : 'Cancel order'}
      </Button>
      <ConfirmDialog
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        title="Cancel this purchase order?"
        description="This purchase order will be marked cancelled and cannot be reopened."
        confirmLabel="Cancel order"
        cancelLabel="Keep order"
        variant="destructive"
        busy={working}
        onConfirm={cancel}
      />
    </>
  );
}
