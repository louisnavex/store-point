'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { History } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { backfillFinanceHistory } from './actions';

export function BackfillButton({ storeId }: { storeId: string }) {
  const router = useRouter();
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  async function run() {
    setBusy(true);
    const result = await backfillFinanceHistory(storeId);
    setBusy(false);
    if ('error' in result) {
      toast.error(result.error);
      return;
    }
    setConfirmOpen(false);
    toast.success('Historical sales and refunds posted to the ledger');
    router.refresh();
  }

  return (
    <>
      <Button size="sm" variant="outline" onClick={() => setConfirmOpen(true)} disabled={busy}>
        <History className="h-4 w-4" /> {busy ? 'Posting history…' : 'Post past sales'}
      </Button>
      <ConfirmDialog
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        title="Post historical sales and refunds?"
        description="All unposted historical sales and refunds will be recorded in the ledger. Already-posted transactions are safely skipped."
        confirmLabel="Post past sales"
        busy={busy}
        onConfirm={run}
      />
    </>
  );
}
