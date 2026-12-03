'use client';

import { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { ArrowUpFromLine, Plus, Trash2 } from 'lucide-react';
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
import { FINANCE_EXPENSE_CATEGORIES } from '@/lib/finance-meta';
import { formatMoney } from '@/lib/utils';
import { recordFinanceExpense } from './actions';

interface AccountOption {
  id: string;
  name: string;
  balanceCents: number;
}

interface ProductOption {
  id: string;
  name: string;
  sku: string;
  costCents: number;
  stockQty: number;
  trackStock: number;
}

interface RestockLine {
  key: number;
  productId: string;
  qty: string;
  unitCost: string;
}

let nextLineKey = 1;

export function RecordExpenseDialog({
  storeId,
  accounts,
  products,
  currency,
  currencySymbol,
  canRestock,
}: {
  storeId: string;
  accounts: AccountOption[];
  products: ProductOption[];
  currency: string;
  currencySymbol?: string;
  canRestock: boolean;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [accountId, setAccountId] = useState(accounts[0]?.id ?? '');
  const [category, setCategory] = useState('restock');
  const [description, setDescription] = useState('');
  const [amount, setAmount] = useState('');
  const [occurredAt, setOccurredAt] = useState('');
  const [lines, setLines] = useState<RestockLine[]>([]);
  const [saving, setSaving] = useState(false);

  const loggedRestock = lines.filter((line) => line.productId);

  const restockTotalCents = useMemo(
    () =>
      loggedRestock.reduce(
        (total, line) =>
          total + Math.round(Number(line.qty || 0)) * Math.round(Number(line.unitCost || 0) * 100),
        0,
      ),
    [loggedRestock],
  );

  const effectiveAmountCents =
    loggedRestock.length > 0 ? restockTotalCents : Math.round(Number(amount || 0) * 100);

  function changeCategory(value: string) {
    setCategory(value);
    if (value !== 'restock') setLines([]);
  }

  function addLine() {
    const first = products[0];
    if (!first) {
      toast.error('Add a tracked product first.');
      return;
    }
    setLines((current) => [
      ...current,
      {
        key: nextLineKey++,
        productId: first.id,
        qty: '1',
        unitCost: (first.costCents / 100).toFixed(2),
      },
    ]);
  }

  function updateLine(key: number, patch: Partial<RestockLine>) {
    setLines((current) => current.map((line) => (line.key === key ? { ...line, ...patch } : line)));
  }

  function chooseProduct(key: number, productId: string) {
    const product = products.find((item) => item.id === productId);
    updateLine(key, {
      productId,
      unitCost: product ? (product.costCents / 100).toFixed(2) : '0',
    });
  }

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!accountId) {
      toast.error('Choose the account the money left from.');
      return;
    }
    if (description.trim().length < 2) {
      toast.error('Add a short description for the expense.');
      return;
    }
    if (effectiveAmountCents <= 0) {
      toast.error('Enter an amount greater than zero.');
      return;
    }
    if (category === 'restock' && loggedRestock.some((line) => Number(line.qty) <= 0)) {
      toast.error('Restock quantities must be positive.');
      return;
    }

    setSaving(true);
    const result = await recordFinanceExpense(storeId, {
      accountId,
      amountCents: effectiveAmountCents,
      category,
      description,
      occurredAt: occurredAt || undefined,
      restockLines:
        category === 'restock' && loggedRestock.length > 0
          ? loggedRestock.map((line) => ({
              productId: line.productId,
              qty: Math.round(Number(line.qty)),
              unitCostCents: Math.round(Number(line.unitCost) * 100),
            }))
          : undefined,
    });
    setSaving(false);
    if ('error' in result) {
      toast.error(result.error);
      return;
    }
    toast.success(
      category === 'restock' && loggedRestock.length > 0
        ? 'Restock recorded — cash and stock updated together'
        : 'Money out recorded',
    );
    setDescription('');
    setAmount('');
    setOccurredAt('');
    setLines([]);
    setOpen(false);
    router.refresh();
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button>
          <ArrowUpFromLine className="h-4 w-4" /> Record money out
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-3xl lg:max-w-4xl">
        <DialogHeader>
          <DialogTitle>Record money out</DialogTitle>
          <DialogDescription>
            Log an expense, supplier restock, or owner withdrawal. It is debited from the chosen account and written to the audit trail.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="grid gap-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <FormLabel required hint="The account the money physically left">Paid from</FormLabel>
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
              <FormLabel required>Category</FormLabel>
              <SelectInput
                value={category}
                onValueChange={changeCategory}
                options={FINANCE_EXPENSE_CATEGORIES.map((item) => ({
                  value: item.value,
                  label: item.label,
                }))}
              />
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <FormLabel required hint="What was paid for">Description</FormLabel>
              <Textarea
                value={description}
                onChange={(event) => setDescription(event.target.value)}
                maxLength={240}
                rows={2}
                placeholder="e.g. Rice and oil restock — Monday delivery"
              />
            </div>
            <div>
              <FormLabel
                required
                hint={
                  loggedRestock.length > 0
                    ? 'Calculated from inventory lines'
                    : 'Amount that left the account'
                }
              >
                Amount
              </FormLabel>
              {loggedRestock.length > 0 ? (
                <div className="flex h-10 items-center rounded-md border bg-muted/40 px-3 text-sm font-semibold">
                  {formatMoney(effectiveAmountCents, currency, currencySymbol)}
                </div>
              ) : (
                <Input
                  type="number"
                  min="0"
                  step="0.01"
                  value={amount}
                  onChange={(event) => setAmount(event.target.value)}
                  placeholder="0.00"
                />
              )}
              <div className="mt-2">
                <FormLabel hint="For backdated purchases">Date</FormLabel>
                <Input
                  type="datetime-local"
                  value={occurredAt}
                  onChange={(event) => setOccurredAt(event.target.value)}
                />
              </div>
            </div>
          </div>

          {category === 'restock' && canRestock && (
            <div className="rounded-lg border p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="text-sm font-medium">Add stock to inventory</div>
                  <p className="text-xs text-muted-foreground">
                    Optional. Each unit is added to stock and weighted-average cost is recalculated in the same transaction as the cash movement.
                  </p>
                </div>
                <Button type="button" variant="outline" size="sm" onClick={addLine} disabled={products.length === 0}>
                  <Plus className="h-3.5 w-3.5" /> Add item
                </Button>
              </div>

              {loggedRestock.length > 0 && (
                <div className="mt-3 space-y-2">
                  {lines.map((line) => (
                    <div key={line.key} className="grid gap-2 sm:grid-cols-[1fr_5rem_7rem_2.25rem]">
                      <SelectInput
                        value={line.productId}
                        onValueChange={(value) => chooseProduct(line.key, value)}
                        options={products.map((product) => ({
                          value: product.id,
                          label: `${product.name} · ${product.sku}`,
                        }))}
                      />
                      <Input
                        type="number"
                        min="1"
                        step="1"
                        value={line.qty}
                        onChange={(event) => updateLine(line.key, { qty: event.target.value })}
                        aria-label="Quantity received"
                      />
                      <Input
                        type="number"
                        min="0"
                        step="0.01"
                        value={line.unitCost}
                        onChange={(event) => updateLine(line.key, { unitCost: event.target.value })}
                        aria-label="Unit cost"
                      />
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        aria-label="Remove restock line"
                        onClick={() => setLines((current) => current.filter((item) => item.key !== line.key))}
                      >
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    </div>
                  ))}
                  <div className="flex justify-end text-xs text-muted-foreground">
                    Inventory total: <strong className="ml-1 text-foreground">{formatMoney(restockTotalCents, currency, currencySymbol)}</strong>
                  </div>
                </div>
              )}
              {products.length === 0 && (
                <p className="mt-2 text-xs text-muted-foreground">No tracked products available.</p>
              )}
            </div>
          )}

          {category === 'restock' && !canRestock && (
            <p className="rounded-md border border-amber-300/60 bg-amber-50 px-3 py-2 text-xs text-amber-800">
              You can record the cash expense, but adding units to inventory requires stock-adjustment permission.
            </p>
          )}

          <div className="flex justify-end gap-2 border-t pt-4">
            <Button type="button" variant="ghost" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={saving}>
              {saving ? 'Recording…' : 'Record money out'}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
