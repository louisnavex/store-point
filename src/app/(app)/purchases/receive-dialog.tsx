'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { PackageCheck } from 'lucide-react';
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
import { formatMoney } from '@/lib/utils';
import { receivePurchaseOrder } from './actions';

interface AccountOption {
  id: string;
  name: string;
  balanceCents: number;
}

interface LineOption {
  id: string;
  productName: string;
  productSku: string;
  qtyOrdered: number;
  qtyReceived: number;
  unitCostCents: number;
}

export function ReceiveOrderDialog({
  storeId,
  orderId,
  orderNumber,
  lines,
  accounts,
  canPay,
  currency,
  currencySymbol,
}: {
  storeId: string;
  orderId: string;
  orderNumber: string;
  lines: LineOption[];
  accounts: AccountOption[];
  canPay: boolean;
  currency: string;
  currencySymbol?: string;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState('');
  const [payNow, setPayNow] = useState(false);
  const [accountId, setAccountId] = useState(accounts[0]?.id ?? '');
  const [saving, setSaving] = useState(false);
  const [qty, setQty] = useState<Record<string, string>>(() =>
    Object.fromEntries(
      lines.map((line) => [line.id, String(Math.max(0, line.qtyOrdered - line.qtyReceived))]),
    ),
  );

  const receivedCents = lines.reduce(
    (total, line) =>
      total + Math.max(0, Math.round(Number(qty[line.id] || 0))) * line.unitCostCents,
    0,
  );
  const completesOrder = lines.every(
    (line) => line.qtyReceived + Math.max(0, Math.round(Number(qty[line.id] || 0))) >= line.qtyOrdered,
  );

  function reset() {
    setQty(
      Object.fromEntries(
        lines.map((line) => [line.id, String(Math.max(0, line.qtyOrdered - line.qtyReceived))]),
      ),
    );
    setNote('');
    setPayNow(false);
  }

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const receiving = lines
      .map((line) => ({ lineId: line.id, qty: Math.round(Number(qty[line.id] || 0)) }))
      .filter((line) => line.qty > 0);
    if (receiving.length === 0) {
      toast.error('Add at least one quantity to receive.');
      return;
    }
    if (payNow && !accountId) {
      toast.error('Choose the account the payment leaves from.');
      return;
    }
    if (payNow && !completesOrder) {
      toast.error('Receive the full order before paying the supplier.');
      return;
    }

    setSaving(true);
    const result = await receivePurchaseOrder(storeId, {
      purchaseOrderId: orderId,
      lines: receiving,
      note,
      paidFromAccountId: payNow ? accountId : null,
    });
    setSaving(false);
    if ('error' in result) {
      toast.error(result.error);
      return;
    }
    toast.success(payNow ? 'Stock received and supplier paid' : 'Stock received — payable recorded');
    reset();
    setOpen(false);
    router.refresh();
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (next) reset();
        setOpen(next);
      }}
    >
      <DialogTrigger asChild>
        <Button>
          <PackageCheck className="h-4 w-4" /> Receive stock
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-3xl lg:max-w-4xl">
        <DialogHeader>
          <DialogTitle>Receive stock · {orderNumber}</DialogTitle>
          <DialogDescription>
            Received units increase stock at weighted-average cost in one transaction. Payment is optional — unpaid value becomes a supplier payable.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="grid gap-4">
          <div className="space-y-2">
            {lines.map((line) => {
              const remaining = line.qtyOrdered - line.qtyReceived;
              return (
                <div
                  key={line.id}
                  className="grid items-center gap-2 rounded-md border p-2 sm:grid-cols-[1fr_6rem_7rem]"
                >
                  <div className="min-w-0">
                    <div className="truncate text-sm font-medium">{line.productName}</div>
                    <div className="text-xs text-muted-foreground">
                      {line.productSku} · {remaining} of {line.qtyOrdered} outstanding
                    </div>
                  </div>
                  <Input
                    type="number"
                    min="0"
                    max={remaining}
                    step="1"
                    value={qty[line.id] ?? '0'}
                    onChange={(event) =>
                      setQty((current) => ({ ...current, [line.id]: event.target.value }))
                    }
                    aria-label={`Quantity received for ${line.productName}`}
                    disabled={remaining === 0}
                  />
                  <div className="text-right text-xs text-muted-foreground">
                    {formatMoney(Math.round(Number(qty[line.id] || 0)) * line.unitCostCents, currency, currencySymbol)}
                  </div>
                </div>
              );
            })}
            {lines.every((line) => line.qtyOrdered - line.qtyReceived === 0) && (
              <p className="rounded-md border border-emerald-300/60 bg-emerald-50 px-3 py-2 text-xs text-emerald-800">
                Everything on this order has already been received.
              </p>
            )}
          </div>

          <div>
            <FormLabel>Receiving note</FormLabel>
            <Textarea
              value={note}
              onChange={(event) => setNote(event.target.value)}
              maxLength={300}
              rows={2}
              placeholder="Delivery note number, short shipment, damaged items…"
            />
          </div>

          {canPay && completesOrder && (
            <div className="rounded-lg border p-3">
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  className="h-4 w-4 rounded border-input"
                  checked={payNow}
                  onChange={(event) => setPayNow(event.target.checked)}
                />
                Pay the supplier now for the full order
              </label>
              {payNow && (
                <div className="mt-3 grid gap-3 sm:grid-cols-2">
                  <div>
                    <FormLabel required>Pay from</FormLabel>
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
                  <div className="flex items-end text-sm text-muted-foreground">
                    Payable to settle: <strong className="ml-1 text-foreground">{formatMoney(receivedCents, currency, currencySymbol)}</strong>
                  </div>
                </div>
              )}
            </div>
          )}
          {canPay && !completesOrder && (
            <p className="rounded-md border border-amber-300/60 bg-amber-50 px-3 py-2 text-xs text-amber-800">
              Supplier payment unlocks when this receipt completes the order. Receive the remaining units first.
            </p>
          )}

          <div className="flex justify-end gap-2 border-t pt-4">
            <Button type="button" variant="ghost" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={saving}>
              {saving ? 'Receiving…' : 'Receive stock'}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
