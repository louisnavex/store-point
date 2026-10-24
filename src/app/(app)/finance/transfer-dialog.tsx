'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { ArrowLeftRight } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { FormLabel } from '@/components/ui/label';
import { SelectInput } from '@/components/ui/select';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { formatMoney } from '@/lib/utils';
import { recordFinanceTransfer } from './actions';

export function TransferDialog({
  storeId,
  accounts,
  currency,
  currencySymbol,
}: {
  storeId: string;
  accounts: Array<{ id: string; name: string; balanceCents: number }>;
  currency: string;
  currencySymbol?: string;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [fromAccountId, setFromAccountId] = useState(accounts[0]?.id ?? '');
  const [toAccountId, setToAccountId] = useState(accounts[1]?.id ?? '');
  const [amount, setAmount] = useState('');
  const [description, setDescription] = useState('');
  const [occurredAt, setOccurredAt] = useState('');
  const [saving, setSaving] = useState(false);

  const options = accounts.map((account) => ({
    value: account.id,
    label: `${account.name} · ${formatMoney(account.balanceCents, currency, currencySymbol)}`,
  }));

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const amountCents = Math.round(Number(amount || 0) * 100);
    if (!fromAccountId || !toAccountId) {
      toast.error('Choose both accounts.');
      return;
    }
    if (fromAccountId === toAccountId) {
      toast.error('Choose two different accounts.');
      return;
    }
    if (amountCents <= 0) {
      toast.error('Enter a transfer amount greater than zero.');
      return;
    }
    setSaving(true);
    const result = await recordFinanceTransfer(storeId, {
      fromAccountId,
      toAccountId,
      amountCents,
      description,
      occurredAt: occurredAt || undefined,
    });
    setSaving(false);
    if ('error' in result) {
      toast.error(result.error);
      return;
    }
    toast.success('Transfer posted');
    setAmount('');
    setDescription('');
    setOccurredAt('');
    setOpen(false);
    router.refresh();
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="outline">
          <ArrowLeftRight className="h-4 w-4" /> Transfer
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Transfer between accounts</DialogTitle>
          <DialogDescription>
            Moving money between accounts posts two balanced lines in one transaction. It never changes total cash.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="grid gap-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <FormLabel required>From</FormLabel>
              <SelectInput value={fromAccountId} onValueChange={setFromAccountId} options={options} />
            </div>
            <div>
              <FormLabel required>To</FormLabel>
              <SelectInput value={toAccountId} onValueChange={setToAccountId} options={options} />
            </div>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <FormLabel required>Amount</FormLabel>
              <Input
                type="number"
                min="0"
                step="0.01"
                value={amount}
                onChange={(event) => setAmount(event.target.value)}
                placeholder="0.00"
              />
              <div className="mt-2">
                <FormLabel hint="Optional date override">Date</FormLabel>
                <Input
                  type="datetime-local"
                  value={occurredAt}
                  onChange={(event) => setOccurredAt(event.target.value)}
                />
              </div>
            </div>
            <div>
              <FormLabel hint="e.g. Bank deposit, till top-up">Note</FormLabel>
              <Input
                value={description}
                onChange={(event) => setDescription(event.target.value)}
                maxLength={240}
                placeholder="Bank deposit"
              />
            </div>
          </div>
          <div className="flex justify-end gap-2 border-t pt-4">
            <Button type="button" variant="ghost" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={saving}>
              {saving ? 'Posting…' : 'Post transfer'}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
