'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { Banknote } from 'lucide-react';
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
import { payPurchaseOrder } from './actions';

interface AccountOption {
  id: string;
  name: string;
  balanceCents: number;
}

export function PayOrderDialog({
  storeId,
  orderId,
  orderNumber,
  supplierName,
  amountCents,
  accounts,
  currency,
  currencySymbol,
}: {
  storeId: string;
  orderId: string;
  orderNumber: string;
  supplierName: string;
  amountCents: number;
  accounts: AccountOption[];
  currency: string;
  currencySymbol?: string;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [accountId, setAccountId] = useState(accounts[0]?.id ?? '');
  const [occurredAt, setOccurredAt] = useState('');
  const [saving, setSaving] = useState(false);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!accountId) {
      toast.error('Choose the account the money leaves from.');
      return;
    }
    setSaving(true);
    const result = await payPurchaseOrder(storeId, {
      purchaseOrderId: orderId,
      accountId,
      occurredAt: occurredAt || undefined,
    });
    setSaving(false);
    if ('error' in result) {
      toast.error(result.error);
      return;
    }
    toast.success('Supplier paid — expense posted to the ledger');
    setOccurredAt('');
    setOpen(false);
    router.refresh();
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button>
          <Banknote className="h-4 w-4" /> Pay supplier
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Pay supplier · {orderNumber}</DialogTitle>
          <DialogDescription>
            Posts an immutable expense of {formatMoney(amountCents, currency, currencySymbol)} to {supplierName} and clears the payable.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="grid gap-4">
          <div className="rounded-md border bg-muted/30 px-3 py-2 text-sm">
            Amount payable: <strong>{formatMoney(amountCents, currency, currencySymbol)}</strong>
          </div>
          <div>
            <FormLabel required>The account the money left</FormLabel>
            <SelectInput
              value={accountId}
              onValueChange={setAccountId}
              options={accounts.map((account) => ({
                value: account.id,
                label: `${account.name} · ${formatMoney(account.balanceCents, currency, currencySymbol)}`,
              }))}
              placeholder="Choose account"
            />
          </div>
          <div>
            <FormLabel hint="For a backdated bank transfer">Payment date</FormLabel>
            <Input
              type="datetime-local"
              value={occurredAt}
              onChange={(event) => setOccurredAt(event.target.value)}
            />
          </div>
          <div className="flex justify-end gap-2 border-t pt-4">
            <Button type="button" variant="ghost" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={saving}>
              {saving ? 'Posting…' : 'Confirm payment'}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
