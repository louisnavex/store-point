'use client';

import { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { PackagePlus, Plus, Sparkles, Trash2 } from 'lucide-react';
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
import { createPurchaseOrder } from './actions';

interface SupplierOption {
  id: string;
  name: string;
}

interface ProductOption {
  id: string;
  name: string;
  sku: string;
  costCents: number;
  stockQty: number;
  lowStockThreshold: number;
}

interface OrderLine {
  key: number;
  productId: string;
  qty: string;
  unitCost: string;
}

let nextLineKey = 1;

function newLine(product: ProductOption, qty = 1): OrderLine {
  return {
    key: nextLineKey++,
    productId: product.id,
    qty: String(qty),
    unitCost: (product.costCents / 100).toFixed(2),
  };
}

export function CreateOrderDialog({
  storeId,
  suppliers,
  products,
  currency,
  currencySymbol,
}: {
  storeId: string;
  suppliers: SupplierOption[];
  products: ProductOption[];
  currency: string;
  currencySymbol?: string;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [supplierId, setSupplierId] = useState(suppliers[0]?.id ?? '');
  const [expectedAt, setExpectedAt] = useState('');
  const [notes, setNotes] = useState('');
  const [place, setPlace] = useState(true);
  const [lines, setLines] = useState<OrderLine[]>([]);
  const [saving, setSaving] = useState(false);

  const totalCents = useMemo(
    () =>
      lines.reduce(
        (total, line) =>
          total + Math.round(Number(line.qty || 0)) * Math.round(Number(line.unitCost || 0) * 100),
        0,
      ),
    [lines],
  );

  const lowStock = useMemo(
    () => products.filter((product) => product.stockQty <= product.lowStockThreshold),
    [products],
  );

  function addLine() {
    const first = products[0];
    if (!first) {
      toast.error('Add a tracked product first.');
      return;
    }
    setLines((current) => [...current, newLine(first)]);
  }

  function addLowStockLines() {
    if (lowStock.length === 0) {
      toast('Nothing is at or below its low-stock threshold.');
      return;
    }
    setLines(
      lowStock.map((product) =>
        newLine(product, Math.max(1, product.lowStockThreshold * 2 - product.stockQty)),
      ),
    );
  }

  function updateLine(key: number, patch: Partial<OrderLine>) {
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
    if (!supplierId) {
      toast.error('Choose a supplier.');
      return;
    }
    if (lines.length === 0) {
      toast.error('Add at least one product.');
      return;
    }
    if (lines.some((line) => Number(line.qty) <= 0)) {
      toast.error('Order quantities must be positive.');
      return;
    }
    const productIds = lines.map((line) => line.productId);
    if (new Set(productIds).size !== productIds.length) {
      toast.error('Each product can appear only once.');
      return;
    }

    setSaving(true);
    const result = await createPurchaseOrder(storeId, {
      supplierId,
      expectedAt: expectedAt || undefined,
      notes,
      place,
      lines: lines.map((line) => ({
        productId: line.productId,
        qtyOrdered: Math.round(Number(line.qty)),
        unitCostCents: Math.round(Number(line.unitCost) * 100),
      })),
    });
    setSaving(false);
    if ('error' in result) {
      toast.error(result.error);
      return;
    }
    toast.success(place ? 'Purchase order placed' : 'Draft purchase order saved');
    setLines([]);
    setNotes('');
    setExpectedAt('');
    setOpen(false);
    router.refresh();
    if (result.orderId) router.push(`/purchases/${result.orderId}`);
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button>
          <PackagePlus className="h-4 w-4" /> New purchase order
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>New purchase order</DialogTitle>
          <DialogDescription>
            Order stock from a supplier. Receiving later updates inventory at weighted-average cost and creates a payable until you pay it.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="grid gap-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <FormLabel required>Supplier</FormLabel>
              <SelectInput
                value={supplierId}
                onValueChange={setSupplierId}
                options={suppliers.map((supplier) => ({ value: supplier.id, label: supplier.name }))}
                placeholder="Choose supplier"
              />
            </div>
            <div>
              <FormLabel hint="When you expect delivery">Expected date</FormLabel>
              <Input
                type="date"
                value={expectedAt}
                onChange={(event) => setExpectedAt(event.target.value)}
              />
            </div>
          </div>

          <div className="rounded-lg border p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="text-sm font-medium">Order lines</div>
                <p className="text-xs text-muted-foreground">
                  Quantities are ordered now and received later — stock only moves on receipt.
                </p>
              </div>
              <div className="flex gap-2">
                <Button type="button" variant="outline" size="sm" onClick={addLowStockLines}>
                  <Sparkles className="h-3.5 w-3.5" /> Add low-stock items
                </Button>
                <Button type="button" variant="outline" size="sm" onClick={addLine} disabled={products.length === 0}>
                  <Plus className="h-3.5 w-3.5" /> Add item
                </Button>
              </div>
            </div>

            {lines.length > 0 && (
              <div className="mt-3 space-y-2">
                {lines.map((line) => (
                  <div key={line.key} className="grid gap-2 sm:grid-cols-[1fr_5rem_7rem_2.25rem]">
                    <SelectInput
                      value={line.productId}
                      onValueChange={(value) => chooseProduct(line.key, value)}
                      options={products.map((product) => ({
                        value: product.id,
                        label: `${product.name} · ${product.sku} · ${product.stockQty} in stock`,
                      }))}
                    />
                    <Input
                      type="number"
                      min="1"
                      step="1"
                      value={line.qty}
                      onChange={(event) => updateLine(line.key, { qty: event.target.value })}
                      aria-label="Quantity ordered"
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
                      aria-label="Remove order line"
                      onClick={() => setLines((current) => current.filter((item) => item.key !== line.key))}
                    >
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  </div>
                ))}
                <div className="flex justify-end text-xs text-muted-foreground">
                  Order total: <strong className="ml-1 text-foreground">{formatMoney(totalCents, currency, currencySymbol)}</strong>
                </div>
              </div>
            )}
            {products.length === 0 && (
              <p className="mt-2 text-xs text-muted-foreground">No tracked products available.</p>
            )}
          </div>

          <div>
            <FormLabel>Notes</FormLabel>
            <Textarea
              value={notes}
              onChange={(event) => setNotes(event.target.value)}
              maxLength={500}
              rows={2}
              placeholder="Delivery instructions, agreed discounts, reference…"
            />
          </div>

          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              className="h-4 w-4 rounded border-input"
              checked={place}
              onChange={(event) => setPlace(event.target.checked)}
            />
            Place the order now (leave unchecked to keep it as a draft)
          </label>

          <div className="flex justify-end gap-2 border-t pt-4">
            <Button type="button" variant="ghost" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={saving}>
              {saving ? 'Saving…' : place ? 'Place purchase order' : 'Save draft'}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
