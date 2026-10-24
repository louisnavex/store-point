'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { Scale } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { FormLabel } from '@/components/ui/label';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { formatMoney } from '@/lib/utils';
import { recordFinanceReconciliation } from './actions';

export function ReconcileDialog({
  storeId,
  accountId,
  accountName,
  expectedCents,
  currency,
  currencySymbol,
  canAdjust,
}: {
  storeId: string;
  accountId: string;
  accountName: string;
  expectedCents: number;
  currency: string;
  currencySymbol?: string;
  canAdjust: boolean;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [counted, setCounted] = useState('');
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);

  const countedCents = Math.round(Number(counted || 0) * 100);
  const varianceCents = counted ? countedCents - expectedCents : 0;

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!counted) {
      toast.error('Enter the physically counted balance.');
      return;
    }
    if (varianceCents !== 0 && !canAdjust && note.trim().length < 4) {
      toast.error('Explain the variance so a higher-up can review it.');
      return;
    }
    setSaving(true);
    const result = await recordFinanceReconciliation(storeId, {
      accountId,
      countedCents,
      note,
    });
    setSaving(false);
    if ('error' in result) {
      toast.error(result.error);
      return;
    }
    toast.success(
      varianceCents === 0
        ? 'Account reconciled — no variance'
        : canAdjust
          ? 'Count recorded and variance posted as a correction'
          : 'Count recorded — variance flagged for review',
    );
    setCounted('');
    setNote('');
    setOpen(false);
    router.refresh();
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="outline">
          <Scale className="h-4 w-4" /> Reconcile
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Reconcile · {accountName}</DialogTitle>
          <DialogDescription>
            Record the physical count. Expected ledger balance:{' '}
            <strong className="text-foreground">{formatMoney(expectedCents, currency, currencySymbol)}</strong>.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="grid gap-4">
          <div>
            <FormLabel required hint="What is actually there right now">Counted balance</FormLabel>
            <Input
              autoFocus
              type="number"
              min="0"
              step="0.01"
              value={counted}
              onChange={(event) => setCounted(event.target.value)}
              placeholder="0.00"
            />
          </div>

          {counted && (
            <div
              className={
                varianceCents === 0
                  ? 'rounded-md border bg-success/10 px-3 py-2 text-sm text-success'
                  : 'rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-800'
              }
            >
              Variance: <strong>{formatMoney(varianceCents, currency, currencySymbol)}</strong>
              {varianceCents !== 0 && (
                <span className="ml-1">
                  {canAdjust
                    ? '— will be posted as a correction in the same transaction.'
                    : '— will be flagged as a discrepancy for a correction-authorised user.'}
                </span>
              )}
            </div>
          )}

          <div>
            <FormLabel hint="Required when there is a variance if you cannot post corrections">Note</FormLabel>
            <Input
              value={note}
              onChange={(event) => setNote(event.target.value)}
              maxLength={300}
              placeholder="e.g. Counted by manager, ₦200 short"
            />
          </div>

          <div className="flex justify-end gap-2 border-t pt-4">
            <Button type="button" variant="ghost" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={saving}>
              {saving ? 'Recording…' : 'Record count'}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
