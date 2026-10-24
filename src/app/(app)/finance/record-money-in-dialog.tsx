'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { ArrowDownToLine } from 'lucide-react';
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
import { FINANCE_MONEY_IN_CATEGORIES } from '@/lib/finance-meta';
import { formatMoney } from '@/lib/utils';
import { recordFinanceMoneyIn } from './actions';

export function RecordMoneyInDialog({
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
  const [accountId, setAccountId] = useState(accounts[0]?.id ?? '');
  const [category, setCategory] = useState('capital');
  const [amount, setAmount] = useState('');
  const [description, setDescription] = useState('');
  const [occurredAt, setOccurredAt] = useState('');
  const [saving, setSaving] = useState(false);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const amountCents = Math.round(Number(amount || 0) * 100);
    if (!accountId) {
      toast.error('Choose an account.');
      return;
    }
    if (amountCents <= 0) {
      toast.error('Enter an amount greater than zero.');
      return;
    }
    if (description.trim().length < 2) {
      toast.error('Add a short description.');
      return;
    }
    setSaving(true);
    const result = await recordFinanceMoneyIn(storeId, {
      accountId,
      amountCents,
      category,
      description,
      occurredAt: occurredAt || undefined,
    });
    setSaving(false);
    if ('error' in result) {
      toast.error(result.error);
      return;
    }
    toast.success('Money in recorded');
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
          <ArrowDownToLine className="h-4 w-4" /> Money in
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Record money in</DialogTitle>
          <DialogDescription>
            Log owner capital, a loan, or other money entering an account. Sales are posted automatically from the POS.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="grid gap-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <FormLabel required>Into account</FormLabel>
              <SelectInput
                value={accountId}
                onValueChange={setAccountId}
                options={accounts.map((account) => ({
                  value: account.id,
                  label: `${account.name} · ${formatMoney(account.balanceCents, currency, currencySymbol)}`,
                }))}
              />
            </div>
            <div>
              <FormLabel required>Source</FormLabel>
              <SelectInput
                value={category}
                onValueChange={setCategory}
                options={FINANCE_MONEY_IN_CATEGORIES.map((item) => ({ value: item.value, label: item.label }))}
              />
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
                <FormLabel hint="For backdated deposits">Date</FormLabel>
                <Input
                  type="datetime-local"
                  value={occurredAt}
                  onChange={(event) => setOccurredAt(event.target.value)}
                />
              </div>
            </div>
            <div>
              <FormLabel required>Description</FormLabel>
              <Input
                value={description}
                onChange={(event) => setDescription(event.target.value)}
                maxLength={240}
                placeholder="e.g. Owner capital for December stock"
              />
            </div>
          </div>

          <div className="flex justify-end gap-2 border-t pt-4">
            <Button type="button" variant="ghost" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={saving}>
              {saving ? 'Recording…' : 'Record money in'}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
