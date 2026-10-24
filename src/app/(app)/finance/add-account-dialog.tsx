'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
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
import {
  FINANCE_ACCOUNT_KINDS,
  PAYMENT_METHODS,
} from '@/lib/finance-meta';
import { createFinanceAccount } from './actions';

export function AddAccountDialog({
  storeId,
  canSetOpening,
}: {
  storeId: string;
  canSetOpening: boolean;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [kind, setKind] = useState('cash');
  const [provider, setProvider] = useState('');
  const [accountRef, setAccountRef] = useState('');
  const [note, setNote] = useState('');
  const [opening, setOpening] = useState('');
  const [paymentMethod, setPaymentMethod] = useState('none');
  const [saving, setSaving] = useState(false);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (name.trim().length < 2) {
      toast.error('Give the account a clear name.');
      return;
    }
    setSaving(true);
    const result = await createFinanceAccount(storeId, {
      name,
      kind,
      provider,
      accountRef,
      note,
      openingBalanceCents: canSetOpening && opening ? Math.round(Number(opening) * 100) : 0,
      paymentMethod: paymentMethod === 'none' ? null : paymentMethod,
    });
    setSaving(false);
    if ('error' in result) {
      toast.error(result.error);
      return;
    }
    toast.success('Account created');
    setName('');
    setKind('cash');
    setProvider('');
    setAccountRef('');
    setNote('');
    setOpening('');
    setPaymentMethod('none');
    setOpen(false);
    router.refresh();
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="outline">
          <Plus className="h-4 w-4" /> Add account
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Add a money account</DialogTitle>
          <DialogDescription>
            An account is a place money actually sits. Its balance is built from the ledger — never typed in later.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="grid gap-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <FormLabel required hint="e.g. GTBank main, Shop till, Moniepoint">
                Account name
              </FormLabel>
              <Input autoFocus value={name} onChange={(event) => setName(event.target.value)} maxLength={80} />
            </div>
            <div>
              <FormLabel required>Account type</FormLabel>
              <SelectInput
                value={kind}
                onValueChange={setKind}
                options={FINANCE_ACCOUNT_KINDS.map((item) => ({ value: item.value, label: item.label }))}
              />
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <FormLabel hint="Bank, mobile-money operator, or processor">Provider</FormLabel>
              <Input value={provider} onChange={(event) => setProvider(event.target.value)} maxLength={80} placeholder="e.g. Moniepoint" />
            </div>
            <div>
              <FormLabel hint="Masked reference only — never a full card number">Account reference</FormLabel>
              <Input value={accountRef} onChange={(event) => setAccountRef(event.target.value)} maxLength={80} placeholder="•••• 4821" />
            </div>
          </div>

          <div>
            <FormLabel hint="Optional internal note">Note</FormLabel>
            <Textarea value={note} onChange={(event) => setNote(event.target.value)} maxLength={300} rows={2} />
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <FormLabel
                hint={canSetOpening ? 'Opening cash already in this account' : 'Requires correction permission'}
              >
                Opening balance
              </FormLabel>
              <Input
                type="number"
                min="0"
                step="0.01"
                value={opening}
                disabled={!canSetOpening}
                onChange={(event) => setOpening(event.target.value)}
                placeholder="0.00"
              />
            </div>
            <div>
              <FormLabel hint="Sales with this method post here automatically">Route payments</FormLabel>
              <SelectInput
                value={paymentMethod}
                onValueChange={setPaymentMethod}
                options={[
                  { value: 'none', label: 'Do not map yet' },
                  ...PAYMENT_METHODS.map((method) => ({ value: method.value, label: method.label })),
                ]}
              />
            </div>
          </div>

          <p className="rounded-md border bg-muted/30 px-3 py-2 text-xs text-muted-foreground">
            Every account creation, opening balance, and payment-routing change is written to the immutable audit trail.
          </p>

          <div className="flex justify-end gap-2 border-t pt-4">
            <Button type="button" variant="ghost" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={saving}>
              {saving ? 'Creating…' : 'Create account'}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
