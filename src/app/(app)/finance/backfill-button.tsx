'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { History } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { backfillFinanceHistory } from './actions';

export function BackfillButton({ storeId }: { storeId: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);

  async function run() {
    if (
      !window.confirm(
        'Post all historical sales and refunds to the ledger? This is idempotent — already-posted transactions are skipped.',
      )
    ) {
      return;
    }
    setBusy(true);
    const result = await backfillFinanceHistory(storeId);
    setBusy(false);
    if ('error' in result) {
      toast.error(result.error);
      return;
    }
    toast.success('Historical sales and refunds posted to the ledger');
    router.refresh();
  }

  return (
    <Button size="sm" variant="outline" onClick={run} disabled={busy}>
      <History className="h-4 w-4" /> {busy ? 'Posting history…' : 'Post past sales'}
    </Button>
  );
}
