'use client';
import * as React from 'react';
import Link from 'next/link';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { v7 as uuidv7 } from 'uuid';
import {
  Search,
  Plus,
  Minus,
  ShoppingCart,
  Trash2,
  User2,
  UserPlus,
  X,
  CheckCircle2,
  PauseCircle,
  PlayCircle,
  Split,
  LockOpen,
  Lock,
  Layers,
} from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { cn, formatMoney } from '@/lib/utils';
import { checkout, openShiftAction, closeShiftAction } from './actions';
import { createCustomer } from '@/app/(app)/customers/actions';
import { SelectInput } from '@/components/ui/select';
import type { PaymentMethod } from '@/lib/types';

interface ProductLite {
  id: string;
  sku: string;
  name: string;
  description: string;
  categoryId: string | null;
  categoryName: string | null;
  imageUrl: string | null;
  sellCents: number;
  stockQty: number;
  lowStockThreshold: number;
  active: 0 | 1;
  trackStock: 0 | 1;
}

interface VariantLite {
  id: string;
  productId: string;
  sku: string;
  name: string;
  priceDeltaCents: number;
  stockQty: number;
}

interface CategoryLite {
  id: string;
  name: string;
}

interface CustomerLite {
  id: string;
  name: string;
  phone: string;
}

interface ActiveShiftInfo {
  id: string;
  cashierName: string;
  openingFloatCents: number;
  cashSalesCents: number;
  cashRefundsCents: number;
  expectedCashCents: number;
  openedAt: string;
  note: string;
}

interface Props {
  storeId: string;
  currency: string;
  currencySymbol?: string;
  canCreateCustomer?: boolean;
  canViewCashup?: boolean;
  initialShift?: ActiveShiftInfo | null;
  categories?: CategoryLite[];
  products: ProductLite[];
  variants?: VariantLite[];
  customers: CustomerLite[];
}

interface CartLine {
  productId: string;
  variantId?: string | null;
  qty: number;
}

interface HeldCartRecord {
  id: string;
  label: string;
  savedAt: string;
  customerId: string;
  discount: string;
  lines: CartLine[];
}

interface SplitLeg {
  id: string;
  method: PaymentMethod;
  amount: string;
}

function lineKey(productId: string, variantId?: string | null): string {
  return `${productId}::${variantId ?? ''}`;
}

export function PosClient({
  storeId,
  currency,
  currencySymbol,
  canCreateCustomer = false,
  canViewCashup = false,
  initialShift = null,
  categories = [],
  products,
  variants = [],
  customers: initialCustomers,
}: Props) {
  const router = useRouter();
  const searchInputRef = useRef<HTMLInputElement>(null);

  const [query, setQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<string>('all');
  const [cart, setCart] = useState<CartLine[]>([]);
  const [customerList, setCustomerList] = useState<CustomerLite[]>(initialCustomers);
  const [customerId, setCustomerId] = useState<string>('');
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('cash');
  const [splitMode, setSplitMode] = useState(false);
  const [splitLegs, setSplitLegs] = useState<SplitLeg[]>([
    { id: 'leg-1', method: 'cash', amount: '' },
    { id: 'leg-2', method: 'card', amount: '' },
  ]);
  const [discount, setDiscount] = useState<string>('');
  const [busy, setBusy] = useState(false);

  // Held / parked carts (persisted per-store in localStorage)
  const heldStorageKey = `storepoint:pos:held:${storeId}`;
  const [heldCarts, setHeldCarts] = useState<HeldCartRecord[]>([]);
  const [heldOpen, setHeldOpen] = useState(false);

  // Variant picker
  const [variantPickProduct, setVariantPickProduct] = useState<ProductLite | null>(null);

  // Inline New Customer dialog
  const [newCustOpen, setNewCustOpen] = useState(false);
  const [newCustName, setNewCustName] = useState('');
  const [newCustPhone, setNewCustPhone] = useState('');
  const [newCustEmail, setNewCustEmail] = useState('');
  const [newCustBusy, setNewCustBusy] = useState(false);

  // Shift drawer session state & dialogs
  const [shift, setShift] = useState<ActiveShiftInfo | null>(initialShift);
  const [openShiftDialog, setOpenShiftDialog] = useState(false);
  const [openFloatInput, setOpenFloatInput] = useState('0.00');
  const [openShiftNote, setOpenShiftNote] = useState('');
  const [closeShiftDialog, setCloseShiftDialog] = useState(false);
  const [countedCashInput, setCountedCashInput] = useState('');
  const [closeShiftNote, setCloseShiftNote] = useState('');
  const [shiftBusy, setShiftBusy] = useState(false);

  useEffect(() => {
    setCustomerList(initialCustomers);
  }, [initialCustomers]);

  useEffect(() => {
    setShift(initialShift);
  }, [initialShift]);

  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(heldStorageKey);
      if (!raw) {
        setHeldCarts([]);
        return;
      }
      const parsed = JSON.parse(raw) as unknown;
      if (Array.isArray(parsed)) {
        setHeldCarts(parsed.slice(0, 12) as HeldCartRecord[]);
      }
    } catch {
      setHeldCarts([]);
    }
  }, [heldStorageKey]);

  function persistHeldCarts(next: HeldCartRecord[]) {
    const trimmed = next.slice(0, 12);
    setHeldCarts(trimmed);
    try {
      window.localStorage.setItem(heldStorageKey, JSON.stringify(trimmed));
    } catch {
      /* ignore quota errors */
    }
  }

  const variantsByProduct = useMemo(() => {
    const map = new Map<string, VariantLite[]>();
    for (const v of variants) {
      const list = map.get(v.productId) ?? [];
      list.push(v);
      map.set(v.productId, list);
    }
    return map;
  }, [variants]);

  const variantById = useMemo(() => new Map(variants.map((v) => [v.id, v])), [variants]);

  const hasUncategorized = useMemo(
    () => categories.length > 0 && products.some((p) => !p.categoryId),
    [categories.length, products],
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const byCategory =
      selectedCategory === 'all'
        ? products
        : selectedCategory === 'uncategorized'
          ? products.filter((p) => !p.categoryId)
          : products.filter((p) => p.categoryId === selectedCategory);
    if (!q) return byCategory.slice(0, 24);
    return byCategory
      .filter((p) => {
        if (
          p.name.toLowerCase().includes(q) ||
          p.sku.toLowerCase().includes(q) ||
          p.description.toLowerCase().includes(q) ||
          (p.categoryName?.toLowerCase().includes(q) ?? false)
        ) {
          return true;
        }
        const pVars = variantsByProduct.get(p.id) ?? [];
        return pVars.some(
          (v) => v.name.toLowerCase().includes(q) || v.sku.toLowerCase().includes(q),
        );
      })
      .slice(0, 24);
  }, [products, query, selectedCategory, variantsByProduct]);

  const cartDetailed = cart
    .map((line) => {
      const p = products.find((x) => x.id === line.productId);
      if (!p) return null;
      const v = line.variantId ? variantById.get(line.variantId) : undefined;
      const unitCents = Math.max(0, p.sellCents + (v?.priceDeltaCents ?? 0));
      return {
        ...line,
        key: lineKey(line.productId, line.variantId),
        name: p.name,
        variantName: v?.name ?? null,
        sku: v?.sku ?? p.sku,
        unitCents,
        stockQty: v ? Math.min(p.stockQty, v.stockQty) : p.stockQty,
        subtotal: line.qty * unitCents,
      };
    })
    .filter((x): x is NonNullable<typeof x> => x !== null);

  const subtotal = cartDetailed.reduce((a, l) => a + l.subtotal, 0);
  const discountCents = Math.max(0, Math.round(Number(discount || 0) * 100)) || 0;
  const total = Math.max(0, subtotal - discountCents);
  const totalUnits = cart.reduce((sum, l) => sum + l.qty, 0);

  const splitSumCents = useMemo(
    () =>
      splitLegs.reduce((sum, leg) => {
        const cents = Math.max(0, Math.round(Number(leg.amount || 0) * 100)) || 0;
        return sum + cents;
      }, 0),
    [splitLegs],
  );
  const splitRemainingCents = total - splitSumCents;

  function add(p: ProductLite, variant?: VariantLite | null) {
    if (!p.active) {
      toast.error(`${p.name} is inactive`);
      return;
    }
    const isService = p.trackStock === 0;
    const maxProductStock = p.stockQty;
    const maxVariantStock = variant ? variant.stockQty : maxProductStock;
    if (!isService && maxVariantStock <= 0) {
      toast.error(`${p.name}${variant ? ` (${variant.name})` : ''} is out of stock`);
      return;
    }

    setCart((c) => {
      const currentProductQty = c
        .filter((l) => l.productId === p.id)
        .reduce((s, l) => s + l.qty, 0);
      if (!isService && currentProductQty + 1 > maxProductStock) {
        toast.error(`Only ${maxProductStock} in stock for ${p.name}`);
        return c;
      }

      const targetKey = lineKey(p.id, variant?.id ?? null);
      const found = c.find((l) => lineKey(l.productId, l.variantId) === targetKey);
      if (found) {
        if (!isService && variant && found.qty + 1 > variant.stockQty) {
          toast.error(`Only ${variant.stockQty} in stock for ${variant.name}`);
          return c;
        }
        return c.map((l) =>
          lineKey(l.productId, l.variantId) === targetKey ? { ...l, qty: l.qty + 1 } : l,
        );
      }
      return [...c, { productId: p.id, variantId: variant?.id ?? null, qty: 1 }];
    });
  }

  function handleProductTap(p: ProductLite) {
    const pVariants = variantsByProduct.get(p.id) ?? [];
    if (pVariants.length > 0) {
      setVariantPickProduct(p);
      return;
    }
    add(p, null);
  }

  function handleSearchKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key !== 'Enter') return;
    const q = query.trim().toLowerCase();
    if (!q) return;

    // 1. Exact SKU match on an active variant first
    const variantMatch = variants.find((v) => v.sku.toLowerCase() === q);
    if (variantMatch) {
      const parent = products.find((p) => p.id === variantMatch.productId);
      if (parent && parent.active) {
        e.preventDefault();
        add(parent, variantMatch);
        setQuery('');
        toast.success(`Scanned ${parent.name} (${variantMatch.name})`);
        searchInputRef.current?.focus();
        return;
      }
    }

    // 2. Exact SKU match on a product
    const productMatch = products.find((p) => p.sku.toLowerCase() === q);
    if (productMatch) {
      e.preventDefault();
      if (!productMatch.active) {
        toast.error(`${productMatch.name} is inactive`);
        return;
      }
      const pVars = variantsByProduct.get(productMatch.id) ?? [];
      if (pVars.length > 0) {
        setVariantPickProduct(productMatch);
      } else {
        add(productMatch, null);
        toast.success(`Scanned ${productMatch.name}`);
      }
      setQuery('');
      searchInputRef.current?.focus();
    }
  }

  function inc(targetKey: string) {
    setCart((c) =>
      c.map((l) => {
        if (lineKey(l.productId, l.variantId) !== targetKey) return l;
        const p = products.find((x) => x.id === l.productId);
        if (!p) return l;
        if (p.trackStock === 1) {
          const totalForProd = c
            .filter((x) => x.productId === l.productId)
            .reduce((s, x) => s + x.qty, 0);
          if (totalForProd + 1 > p.stockQty) {
            toast.error(`Only ${p.stockQty} in stock for ${p.name}`);
            return l;
          }
          if (l.variantId) {
            const v = variantById.get(l.variantId);
            if (v && l.qty + 1 > v.stockQty) {
              toast.error(`Only ${v.stockQty} in stock for ${v.name}`);
              return l;
            }
          }
        }
        return { ...l, qty: l.qty + 1 };
      }),
    );
  }

  function dec(targetKey: string) {
    setCart((c) =>
      c
        .map((l) => (lineKey(l.productId, l.variantId) === targetKey ? { ...l, qty: l.qty - 1 } : l))
        .filter((l) => l.qty > 0),
    );
  }

  function remove(targetKey: string) {
    setCart((c) => c.filter((l) => lineKey(l.productId, l.variantId) !== targetKey));
  }

  function clearAll() {
    setCart([]);
    setDiscount('');
    setCustomerId('');
    setSplitMode(false);
    setSplitLegs([
      { id: 'leg-1', method: 'cash', amount: '' },
      { id: 'leg-2', method: 'card', amount: '' },
    ]);
  }

  function holdCurrentCart() {
    if (cart.length === 0) {
      toast.error('Nothing in the cart to hold');
      return;
    }
    const cust = customerList.find((c) => c.id === customerId);
    const label = cust
      ? cust.name
      : cartDetailed[0]?.name
        ? `${cartDetailed[0].name}${cartDetailed.length > 1 ? ` +${cartDetailed.length - 1}` : ''}`
        : `Cart (${totalUnits} items)`;
    const record: HeldCartRecord = {
      id: uuidv7(),
      label,
      savedAt: new Date().toISOString(),
      customerId,
      discount,
      lines: cart,
    };
    persistHeldCarts([record, ...heldCarts]);
    clearAll();
    toast.success('Cart placed on hold');
  }

  function resumeHeldCart(held: HeldCartRecord) {
    const nextHeld = heldCarts.filter((h) => h.id !== held.id);
    if (cart.length > 0) {
      const cust = customerList.find((c) => c.id === customerId);
      const parkedCurrent: HeldCartRecord = {
        id: uuidv7(),
        label: cust?.name ?? `Parked cart (${totalUnits})`,
        savedAt: new Date().toISOString(),
        customerId,
        discount,
        lines: cart,
      };
      nextHeld.unshift(parkedCurrent);
    }
    // Filter out any product/variant IDs that may no longer exist
    const validLines = held.lines.filter((l) => products.some((p) => p.id === l.productId));
    setCart(validLines);
    setCustomerId(held.customerId || '');
    setDiscount(held.discount || '');
    persistHeldCarts(nextHeld);
    setHeldOpen(false);
    toast.success(`Resumed ${held.label}`);
  }

  function discardHeldCart(id: string) {
    persistHeldCarts(heldCarts.filter((h) => h.id !== id));
    toast.success('Held cart removed');
  }

  function addSplitLeg() {
    if (splitLegs.length >= 6) return;
    setSplitLegs((legs) => [
      ...legs,
      { id: uuidv7(), method: 'mobile', amount: '' },
    ]);
  }

  function removeSplitLeg(id: string) {
    if (splitLegs.length <= 1) return;
    setSplitLegs((legs) => legs.filter((l) => l.id !== id));
  }

  function fillRemainderIntoLeg(id: string) {
    const otherCents = splitLegs
      .filter((l) => l.id !== id)
      .reduce((sum, l) => sum + (Math.max(0, Math.round(Number(l.amount || 0) * 100)) || 0), 0);
    const rem = Math.max(0, total - otherCents);
    setSplitLegs((legs) =>
      legs.map((l) => (l.id === id ? { ...l, amount: (rem / 100).toFixed(2) } : l)),
    );
  }

  async function handleCreateCustomer(e: React.FormEvent) {
    e.preventDefault();
    if (!newCustName.trim()) {
      toast.error('Customer name is required');
      return;
    }
    setNewCustBusy(true);
    const res = await createCustomer({
      name: newCustName.trim(),
      phone: newCustPhone.trim(),
      email: newCustEmail.trim(),
      notes: '',
    });
    setNewCustBusy(false);
    if (!res.ok) {
      toast.error(res.error);
      return;
    }
    const created: CustomerLite = {
      id: res.customer.id,
      name: res.customer.name,
      phone: res.customer.phone,
    };
    setCustomerList((prev) =>
      [...prev, created].sort((a, b) => a.name.localeCompare(b.name)),
    );
    setCustomerId(created.id);
    setNewCustName('');
    setNewCustPhone('');
    setNewCustEmail('');
    setNewCustOpen(false);
    toast.success(`${created.name} added & selected`);
  }

  async function handleOpenShift(e: React.FormEvent) {
    e.preventDefault();
    const floatCents = Math.max(0, Math.round(Number(openFloatInput || 0) * 100)) || 0;
    setShiftBusy(true);
    const res = await openShiftAction({
      openingFloatCents: floatCents,
      note: openShiftNote,
    });
    setShiftBusy(false);
    if (!res.ok) {
      toast.error(res.error);
      return;
    }
    setShift({
      id: res.shift.id,
      cashierName: 'Active shift',
      openingFloatCents: res.shift.openingFloatCents,
      cashSalesCents: 0,
      cashRefundsCents: 0,
      expectedCashCents: res.shift.openingFloatCents,
      openedAt: res.shift.openedAt,
      note: res.shift.note,
    });
    setOpenShiftDialog(false);
    setOpenShiftNote('');
    toast.success('Till drawer opened');
    router.refresh();
  }

  async function handleCloseShift(e: React.FormEvent) {
    e.preventDefault();
    if (!shift) return;
    const countedCents = Math.max(0, Math.round(Number(countedCashInput || 0) * 100));
    if (!Number.isFinite(countedCents) || countedCents < 0) {
      toast.error('Enter counted cash amount');
      return;
    }
    setShiftBusy(true);
    const res = await closeShiftAction({
      shiftId: shift.id,
      countedCashCents: countedCents,
      note: closeShiftNote,
    });
    setShiftBusy(false);
    if (!res.ok) {
      toast.error(res.error);
      return;
    }
    const variance = res.shift.varianceCents ?? 0;
    setShift(null);
    setCloseShiftDialog(false);
    setCountedCashInput('');
    setCloseShiftNote('');
    toast.success(
      variance === 0
        ? 'Till closed — balanced cleanly'
        : `Till closed — variance ${variance > 0 ? '+' : ''}${formatMoney(variance, currency, currencySymbol)}`,
    );
    router.refresh();
  }

  async function doCheckout() {
    if (cart.length === 0) {
      toast.error('Cart is empty');
      return;
    }

    let splitPayload: Array<{ method: PaymentMethod; amountCents: number }> | undefined;
    if (splitMode && total > 0) {
      const legs = splitLegs
        .map((l) => ({
          method: l.method,
          amountCents: Math.max(0, Math.round(Number(l.amount || 0) * 100)) || 0,
        }))
        .filter((l) => l.amountCents > 0);
      if (legs.length === 0) {
        toast.error('Enter amounts for at least one payment leg');
        return;
      }
      const sum = legs.reduce((a, l) => a + l.amountCents, 0);
      if (sum !== total) {
        toast.error('Split payment legs must add up exactly to the sale total');
        return;
      }
      splitPayload = legs;
    }

    setBusy(true);
    const fd = new FormData();
    fd.append('paymentMethod', paymentMethod);
    if (splitPayload) fd.append('payments', JSON.stringify(splitPayload));
    if (customerId) fd.append('customerId', customerId);
    if (discountCents) fd.append('discountCents', String(discountCents));
    fd.append('lines', JSON.stringify(cart));
    fd.append('idempotencyKey', uuidv7());
    const res = await checkout(null, fd);
    setBusy(false);
    if (!res.ok) {
      toast.error(res.error);
      return;
    }
    toast.success('Sale recorded');
    router.push(`/sales/${res.saleId}/receipt`);
  }

  const countedPreviewCents = Math.max(0, Math.round(Number(countedCashInput || 0) * 100)) || 0;
  const closeVariancePreview = shift ? countedPreviewCents - shift.expectedCashCents : 0;

  const cartInnerUI = (
    <>
      {/* Customer + inline create */}
      <div className="rounded-md border bg-muted/30 p-3">
        <div className="mb-1.5 flex items-center justify-between gap-2">
          <span className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            <User2 className="h-3.5 w-3.5" /> Customer
          </span>
          {canCreateCustomer && (
            <button
              type="button"
              onClick={() => setNewCustOpen(true)}
              className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"
            >
              <UserPlus className="h-3.5 w-3.5" /> New customer
            </button>
          )}
        </div>
        <SelectInput
          value={customerId || '__walkin__'}
          onValueChange={(v) => setCustomerId(v === '__walkin__' ? '' : v)}
          options={[
            { value: '__walkin__', label: 'Walk-in (no customer)' },
            ...customerList.map((c) => ({
              value: c.id,
              label: `${c.name}${c.phone ? ' · ' + c.phone : ''}`,
            })),
          ]}
        />
      </div>

      {/* Lines */}
      <ul className="min-h-0 flex-1 divide-y overflow-y-auto scroll-thin">
        {cartDetailed.length === 0 && (
          <li className="py-8 text-center text-sm text-muted-foreground">
            Tap a product or scan a SKU to add it.
          </li>
        )}
        {cartDetailed.map((l) => (
          <li key={l.key} className="flex items-center justify-between gap-2 py-2.5">
            <div className="min-w-0">
              <div className="truncate text-sm font-medium">{l.name}</div>
              {l.variantName ? (
                <div className="truncate text-[11px] font-medium text-primary">
                  {l.variantName} · {l.sku}
                </div>
              ) : null}
              <div className="text-xs text-muted-foreground tabular-nums">
                {formatMoney(l.unitCents, currency, currencySymbol)} × {l.qty} ={' '}
                {formatMoney(l.subtotal, currency, currencySymbol)}
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-1">
              <Button
                size="icon"
                variant="outline"
                onClick={() => dec(l.key)}
                aria-label={`Remove one ${l.name}`}
              >
                <Minus className="h-3.5 w-3.5" />
              </Button>
              <span className="w-7 text-center text-sm font-medium tabular-nums">{l.qty}</span>
              <Button
                size="icon"
                variant="outline"
                onClick={() => inc(l.key)}
                aria-label={`Add one ${l.name}`}
              >
                <Plus className="h-3.5 w-3.5" />
              </Button>
              <Button
                size="icon"
                variant="ghost"
                onClick={() => remove(l.key)}
                aria-label={`Remove ${l.name}`}
              >
                <Trash2 className="h-3.5 w-3.5 text-destructive" />
              </Button>
            </div>
          </li>
        ))}
      </ul>

      {/* Totals & Tender */}
      <div className="space-y-2 border-t pt-3 text-sm">
        <Row label="Subtotal" value={formatMoney(subtotal, currency, currencySymbol)} />
        <div>
          <div className="mb-1 flex items-center justify-between gap-2">
            <span className="text-xs text-muted-foreground">Discount</span>
            <Input
              className="h-9 w-24 text-right tabular-nums"
              type="number"
              step="0.01"
              min="0"
              placeholder="0.00"
              value={discount}
              onChange={(e) => setDiscount(e.target.value)}
            />
          </div>
          {discountCents > 0 && (
            <Row label="Discount applied" value={`-${formatMoney(discountCents, currency, currencySymbol)}`} />
          )}
        </div>

        <div className="pt-1">
          <div className="mb-1.5 flex items-center justify-between gap-2">
            <span className="text-xs uppercase tracking-wide text-muted-foreground">Payment</span>
            <button
              type="button"
              onClick={() => {
                const next = !splitMode;
                setSplitMode(next);
                if (next && total > 0 && splitLegs.every((l) => !l.amount)) {
                  setSplitLegs([
                    { id: 'leg-1', method: 'cash', amount: (total / 100).toFixed(2) },
                    { id: 'leg-2', method: 'card', amount: '' },
                  ]);
                }
              }}
              className="inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-medium text-muted-foreground transition hover:text-foreground"
            >
              <Split className="h-3 w-3" />
              {splitMode ? 'Single tender' : 'Split tender'}
            </button>
          </div>

          {!splitMode ? (
            <SelectInput
              value={paymentMethod}
              onValueChange={(v) => setPaymentMethod(v as PaymentMethod)}
              options={[
                { value: 'cash', label: 'Cash' },
                { value: 'mobile', label: 'Mobile money' },
                { value: 'card', label: 'Card' },
                { value: 'other', label: 'Other' },
              ]}
            />
          ) : (
            <div className="space-y-2 rounded-md border bg-muted/20 p-2.5">
              {splitLegs.map((leg, idx) => (
                <div key={leg.id} className="flex items-center gap-1.5">
                  <div className="min-w-0 flex-1">
                    <SelectInput
                      value={leg.method}
                      onValueChange={(v) =>
                        setSplitLegs((legs) =>
                          legs.map((x) =>
                            x.id === leg.id ? { ...x, method: v as PaymentMethod } : x,
                          ),
                        )
                      }
                      options={[
                        { value: 'cash', label: 'Cash' },
                        { value: 'mobile', label: 'Mobile' },
                        { value: 'card', label: 'Card' },
                        { value: 'other', label: 'Other' },
                      ]}
                    />
                  </div>
                  <Input
                    type="number"
                    step="0.01"
                    min="0"
                    placeholder="0.00"
                    className="h-9 w-24 text-right tabular-nums"
                    value={leg.amount}
                    onChange={(e) =>
                      setSplitLegs((legs) =>
                        legs.map((x) => (x.id === leg.id ? { ...x, amount: e.target.value } : x)),
                      )
                    }
                  />
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className="h-9 px-2 text-[11px]"
                    title="Fill remaining balance"
                    onClick={() => fillRemainderIntoLeg(leg.id)}
                  >
                    Fill
                  </Button>
                  {splitLegs.length > 1 && idx > 0 ? (
                    <Button
                      type="button"
                      size="icon"
                      variant="ghost"
                      className="h-9 w-8 shrink-0"
                      onClick={() => removeSplitLeg(leg.id)}
                      aria-label="Remove payment leg"
                    >
                      <X className="h-3.5 w-3.5" />
                    </Button>
                  ) : null}
                </div>
              ))}
              <div className="flex items-center justify-between pt-1 text-xs">
                <button
                  type="button"
                  onClick={addSplitLeg}
                  className="font-medium text-primary hover:underline"
                >
                  + Add leg
                </button>
                <span
                  className={cn(
                    'tabular-nums font-medium',
                    splitRemainingCents === 0 ? 'text-success' : 'text-amber-600',
                  )}
                >
                  {splitRemainingCents === 0
                    ? 'Balanced'
                    : splitRemainingCents > 0
                      ? `Remaining ${formatMoney(splitRemainingCents, currency, currencySymbol)}`
                      : `Over by ${formatMoney(-splitRemainingCents, currency, currencySymbol)}`}
                </span>
              </div>
            </div>
          )}
        </div>

        <div className="flex items-center justify-between border-t pt-3 text-lg font-semibold">
          <span>Total</span>
          <span className="tabular-nums">{formatMoney(total, currency, currencySymbol)}</span>
        </div>
      </div>

      <div className="flex gap-2">
        {cart.length > 0 && (
          <Button
            type="button"
            variant="outline"
            size="lg"
            onClick={holdCurrentCart}
            disabled={busy}
            className="shrink-0"
            title="Park cart to serve another customer"
          >
            <PauseCircle className="h-4 w-4" />
            Hold
          </Button>
        )}
        <Button
          onClick={doCheckout}
          disabled={
            busy ||
            cart.length === 0 ||
            (splitMode && total > 0 && splitRemainingCents !== 0)
          }
          size="lg"
          className="flex-1"
        >
          <CheckCircle2 className="h-4 w-4" />
          {busy ? 'Saving…' : `Complete · ${formatMoney(total, currency, currencySymbol)}`}
        </Button>
      </div>
    </>
  );

  return (
    <>
      {/* Operational toolbar: Shift Drawer + Held Carts */}
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-card px-3.5 py-2.5 text-sm">
        <div className="flex flex-wrap items-center gap-2.5">
          {shift ? (
            <>
              <Badge variant="secondary" className="gap-1">
                <LockOpen className="h-3 w-3" /> Drawer open
              </Badge>
              <span className="text-xs text-muted-foreground tabular-nums">
                Float {formatMoney(shift.openingFloatCents, currency, currencySymbol)} · Expected cash{' '}
                <strong className="text-foreground">
                  {formatMoney(shift.expectedCashCents, currency, currencySymbol)}
                </strong>
              </span>
            </>
          ) : (
            <>
              <Badge variant="muted" className="gap-1">
                <Lock className="h-3 w-3" /> Drawer closed
              </Badge>
              <span className="text-xs text-muted-foreground">
                Open a till shift to count your cash drawer at end of shift.
              </span>
            </>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setHeldOpen(true)}
            className="gap-1.5"
          >
            <PauseCircle className="h-4 w-4" />
            Held ({heldCarts.length})
          </Button>
          {shift ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                setCountedCashInput((shift.expectedCashCents / 100).toFixed(2));
                setCloseShiftDialog(true);
              }}
              className="gap-1.5"
            >
              <Lock className="h-4 w-4" />
              Close drawer
            </Button>
          ) : (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setOpenShiftDialog(true)}
              className="gap-1.5"
            >
              <LockOpen className="h-4 w-4" />
              Open drawer
            </Button>
          )}
          {canViewCashup && (
            <Button asChild variant="ghost" size="sm" className="text-xs">
              <Link href="/reports/cashup">Shift history</Link>
            </Button>
          )}
        </div>
      </div>

      <div className="grid gap-4 pb-24 lg:grid-cols-[1fr_23rem] lg:items-start lg:gap-6 lg:pb-0">
        {/* Product area */}
        <Card className="min-w-0">
          <CardHeader className="flex flex-col gap-3 pb-3">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <CardTitle className="text-base">Products</CardTitle>
              <div className="relative w-full sm:max-w-sm">
                <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                <Input
                  ref={searchInputRef}
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  onKeyDown={handleSearchKeyDown}
                  placeholder="Search or scan SKU (Enter)…"
                  className="pl-9 pr-8"
                  autoFocus
                />
                {query ? (
                  <button
                    type="button"
                    aria-label="Clear search"
                    onClick={() => setQuery('')}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded p-0.5 text-muted-foreground hover:text-foreground"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                ) : null}
              </div>
            </div>

            {categories.length > 0 && (
              <div className="scroll-thin flex flex-nowrap items-center gap-1.5 overflow-x-auto pb-1">
                <button
                  type="button"
                  onClick={() => setSelectedCategory('all')}
                  className={cn(
                    'inline-flex h-10 shrink-0 items-center rounded-full border px-3.5 text-xs font-medium whitespace-nowrap transition',
                    selectedCategory === 'all'
                      ? 'border-primary bg-primary text-primary-foreground'
                      : 'border-border bg-background text-muted-foreground hover:text-foreground',
                  )}
                >
                  All
                </button>
                {categories.map((cat) => (
                  <button
                    key={cat.id}
                    type="button"
                    onClick={() => setSelectedCategory(cat.id)}
                    className={cn(
                      'inline-flex h-10 shrink-0 items-center rounded-full border px-3.5 text-xs font-medium whitespace-nowrap transition',
                      selectedCategory === cat.id
                        ? 'border-primary bg-primary text-primary-foreground'
                        : 'border-border bg-background text-muted-foreground hover:text-foreground',
                    )}
                  >
                    {cat.name}
                  </button>
                ))}
                {hasUncategorized && (
                  <button
                    type="button"
                    onClick={() => setSelectedCategory('uncategorized')}
                    className={cn(
                      'inline-flex h-10 shrink-0 items-center rounded-full border px-3.5 text-xs font-medium whitespace-nowrap transition',
                      selectedCategory === 'uncategorized'
                        ? 'border-primary bg-primary text-primary-foreground'
                        : 'border-border bg-background text-muted-foreground hover:text-foreground',
                    )}
                  >
                    Uncategorized
                  </button>
                )}
              </div>
            )}
          </CardHeader>
          <CardContent>
            {filtered.length === 0 ? (
              <p className="py-12 text-center text-sm text-muted-foreground">No products match.</p>
            ) : (
              <div className="grid grid-cols-2 gap-2.5 sm:gap-3 xl:grid-cols-3">
                {filtered.map((p) => {
                  const isService = p.trackStock === 0;
                  const low = !isService && p.stockQty <= p.lowStockThreshold;
                  const out = !isService && p.stockQty <= 0;
                  const pVariants = variantsByProduct.get(p.id) ?? [];
                  const inCart = cart
                    .filter((l) => l.productId === p.id)
                    .reduce((s, l) => s + l.qty, 0);
                  return (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => handleProductTap(p)}
                      disabled={out}
                      className={cn(
                        'group relative flex min-w-0 flex-col items-start gap-2 rounded-xl border bg-card p-2.5 text-left transition-all hover:border-primary hover:shadow-md active:scale-[0.99] sm:p-3',
                        out && 'cursor-not-allowed opacity-50',
                        low && !out && 'border-amber-300/70',
                        inCart > 0 && 'ring-1 ring-primary/40 border-primary/50',
                      )}
                    >
                      <div className="flex w-full items-start gap-2.5">
                        <div className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-lg border bg-muted text-xs font-semibold text-muted-foreground">
                          {p.imageUrl ? (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img
                              src={p.imageUrl}
                              alt=""
                              referrerPolicy="no-referrer"
                              className="h-full w-full object-cover"
                            />
                          ) : (
                            (p.name.trim()[0] ?? '?').toUpperCase()
                          )}
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-sm font-semibold">{p.name}</div>
                          <div className="truncate text-[11px] text-muted-foreground">{p.sku}</div>
                        </div>
                      </div>
                      {p.description && (
                        <p className="hidden line-clamp-2 text-xs text-muted-foreground sm:block">
                          {p.description}
                        </p>
                      )}
                      <div className="mt-auto flex w-full flex-wrap items-center justify-between gap-1.5 pt-0.5">
                        <span className="text-sm font-bold tabular-nums sm:text-base">
                          {formatMoney(p.sellCents, currency, currencySymbol)}
                        </span>
                        <div className="flex flex-wrap items-center gap-1">
                          {pVariants.length > 0 && (
                            <Badge variant="outline" className="gap-0.5 px-1.5 py-0 text-[10px]">
                              <Layers className="h-2.5 w-2.5" />
                              {pVariants.length}
                            </Badge>
                          )}
                          {inCart > 0 && (
                            <Badge variant="default" className="px-1.5 py-0 text-[10px] tabular-nums">
                              {inCart}×
                            </Badge>
                          )}
                          {out ? (
                            <Badge variant="destructive" className="text-[10px]">Out</Badge>
                          ) : low ? (
                            <Badge variant="warning" className="text-[10px]">Low · {p.stockQty}</Badge>
                          ) : isService ? (
                            <Badge variant="muted" className="text-[10px]">Service</Badge>
                          ) : (
                            <Badge variant="muted" className="text-[10px]">Qty: {p.stockQty}</Badge>
                          )}
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </CardContent>
        </Card>

        {/* Desktop Cart */}
        <Card className="hidden flex-col lg:sticky lg:top-[4.5rem] lg:flex lg:max-h-[calc(100dvh-5.5rem)]">
          <CardHeader className="flex shrink-0 flex-row items-center justify-between pb-3">
            <CardTitle className="flex items-center gap-2 text-base">
              <ShoppingCart className="h-4 w-4" /> Cart ({totalUnits})
            </CardTitle>
            {cart.length > 0 && (
              <Button variant="ghost" size="sm" onClick={clearAll}>
                <X className="h-4 w-4" /> Clear
              </Button>
            )}
          </CardHeader>
          <CardContent className="flex min-h-0 flex-1 flex-col gap-3">{cartInnerUI}</CardContent>
        </Card>
      </div>

      {/* Mobile cart button + bottom sheet */}
      <div className="fixed bottom-0 left-0 right-0 z-40 border-t bg-background/95 px-3 pt-2.5 pb-[max(0.75rem,env(safe-area-inset-bottom))] backdrop-blur lg:hidden">
        <Dialog>
          <DialogTrigger asChild>
            <Button size="lg" className="w-full shadow-lg">
              <ShoppingCart className="h-4 w-4" />
              Cart ({totalUnits})
              {cart.length > 0 && <> · {formatMoney(total, currency, currencySymbol)}</>}
            </Button>
          </DialogTrigger>
          <DialogContent
            showClose={false}
            className="gap-0 sm:inset-x-0 sm:bottom-0 sm:top-auto sm:max-h-[88dvh] sm:w-full sm:max-w-full sm:translate-x-0 sm:translate-y-0 sm:rounded-b-none sm:rounded-t-xl sm:p-4"
          >
            <DialogHeader className="mb-3">
              <DialogTitle className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-2">
                  <ShoppingCart className="h-5 w-5" /> Cart ({totalUnits})
                </span>
                <div className="flex items-center gap-1">
                  {cart.length > 0 && (
                    <Button variant="ghost" size="sm" onClick={clearAll}>
                      Clear
                    </Button>
                  )}
                  <DialogClose asChild>
                    <Button variant="ghost" size="icon" aria-label="Close cart" className="h-9 w-9">
                      <X className="h-4 w-4" />
                    </Button>
                  </DialogClose>
                </div>
              </DialogTitle>
            </DialogHeader>
            <div className="flex min-h-0 flex-1 flex-col gap-3">{cartInnerUI}</div>
          </DialogContent>
        </Dialog>
      </div>

      {/* Held Carts Modal */}
      <Dialog open={heldOpen} onOpenChange={setHeldOpen}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Held Carts</DialogTitle>
            <DialogDescription>
              Resume a parked sale or remove old drafts saved on this register.
            </DialogDescription>
          </DialogHeader>
          {heldCarts.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted-foreground">
              No carts are currently on hold.
            </p>
          ) : (
            <div className="max-h-[55dvh] space-y-2 overflow-y-auto pr-1">
              {heldCarts.map((h) => {
                const count = h.lines.reduce((s, l) => s + l.qty, 0);
                const approxCents = h.lines.reduce((s, l) => {
                  const p = products.find((x) => x.id === l.productId);
                  const v = l.variantId ? variantById.get(l.variantId) : undefined;
                  const unit = p ? Math.max(0, p.sellCents + (v?.priceDeltaCents ?? 0)) : 0;
                  return s + unit * l.qty;
                }, 0);
                return (
                  <div
                    key={h.id}
                    className="flex items-center justify-between gap-3 rounded-lg border p-3"
                  >
                    <div className="min-w-0">
                      <div className="truncate text-sm font-semibold">{h.label}</div>
                      <div className="text-xs text-muted-foreground tabular-nums">
                        {count} {count === 1 ? 'item' : 'items'} ·{' '}
                        {formatMoney(approxCents, currency, currencySymbol)} ·{' '}
                        {new Date(h.savedAt).toLocaleTimeString([], {
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5">
                      <Button size="sm" onClick={() => resumeHeldCart(h)} className="gap-1">
                        <PlayCircle className="h-3.5 w-3.5" /> Resume
                      </Button>
                      <Button
                        size="icon"
                        variant="ghost"
                        onClick={() => discardHeldCart(h.id)}
                        aria-label={`Delete ${h.label}`}
                      >
                        <Trash2 className="h-4 w-4 text-destructive" />
                      </Button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* Variant Picker Modal */}
      <Dialog
        open={!!variantPickProduct}
        onOpenChange={(open) => !open && setVariantPickProduct(null)}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{variantPickProduct?.name}</DialogTitle>
            <DialogDescription>Select an option or size to add to cart.</DialogDescription>
          </DialogHeader>
          {variantPickProduct && (
            <div className="space-y-2">
              {(variantsByProduct.get(variantPickProduct.id) ?? []).map((v) => {
                const priceCents = Math.max(0, variantPickProduct.sellCents + v.priceDeltaCents);
                const isService = variantPickProduct.trackStock === 0;
                const out = !isService && (v.stockQty <= 0 || variantPickProduct.stockQty <= 0);
                return (
                  <button
                    key={v.id}
                    type="button"
                    disabled={out}
                    onClick={() => {
                      add(variantPickProduct, v);
                      setVariantPickProduct(null);
                    }}
                    className={cn(
                      'flex w-full items-center justify-between gap-3 rounded-lg border p-3 text-left transition hover:border-primary',
                      out && 'cursor-not-allowed opacity-50',
                    )}
                  >
                    <div className="min-w-0">
                      <div className="font-medium">{v.name}</div>
                      <div className="text-xs text-muted-foreground">SKU {v.sku}</div>
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      <span className="font-semibold tabular-nums">
                        {formatMoney(priceCents, currency, currencySymbol)}
                      </span>
                      {!isService && (
                        <Badge variant={out ? 'destructive' : 'muted'} className="tabular-nums">
                          {out ? 'Out' : `${v.stockQty}`}
                        </Badge>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* Inline New Customer Modal */}
      <Dialog open={newCustOpen} onOpenChange={setNewCustOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>New customer</DialogTitle>
            <DialogDescription>
              Create a customer profile and attach it to this sale immediately.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleCreateCustomer} className="space-y-3">
            <div className="space-y-1.5">
              <Label htmlFor="pos-cust-name">Full name</Label>
              <Input
                id="pos-cust-name"
                value={newCustName}
                onChange={(e) => setNewCustName(e.target.value)}
                required
                placeholder="Jane Banda"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="pos-cust-phone">Phone</Label>
              <Input
                id="pos-cust-phone"
                value={newCustPhone}
                onChange={(e) => setNewCustPhone(e.target.value)}
                placeholder="+260 97 ..."
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="pos-cust-email">Email</Label>
              <Input
                id="pos-cust-email"
                type="email"
                value={newCustEmail}
                onChange={(e) => setNewCustEmail(e.target.value)}
                placeholder="jane@example.com"
              />
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setNewCustOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={newCustBusy}>
                {newCustBusy ? 'Saving…' : 'Save customer'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Open Shift Modal */}
      <Dialog open={openShiftDialog} onOpenChange={setOpenShiftDialog}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Open till drawer</DialogTitle>
            <DialogDescription>
              Record your starting cash float before taking register payments.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleOpenShift} className="space-y-3">
            <div className="space-y-1.5">
              <Label htmlFor="pos-open-float">Opening float ({currency})</Label>
              <Input
                id="pos-open-float"
                type="number"
                step="0.01"
                min="0"
                className="tabular-nums"
                value={openFloatInput}
                onChange={(e) => setOpenFloatInput(e.target.value)}
                required
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="pos-open-note">Note (optional)</Label>
              <Input
                id="pos-open-note"
                value={openShiftNote}
                onChange={(e) => setOpenShiftNote(e.target.value)}
                placeholder="Morning shift"
              />
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setOpenShiftDialog(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={shiftBusy}>
                {shiftBusy ? 'Opening…' : 'Open drawer'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Close Shift Modal */}
      <Dialog open={closeShiftDialog} onOpenChange={setCloseShiftDialog}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Close till drawer</DialogTitle>
            <DialogDescription>
              Count the physical cash in the drawer to reconcile this shift.
            </DialogDescription>
          </DialogHeader>
          {shift && (
            <form onSubmit={handleCloseShift} className="space-y-3">
              <div className="space-y-1.5 rounded-lg border bg-muted/30 p-3 text-sm tabular-nums">
                <Row
                  label="Opening float"
                  value={formatMoney(shift.openingFloatCents, currency, currencySymbol)}
                />
                <Row
                  label="Cash sales"
                  value={`+${formatMoney(shift.cashSalesCents, currency, currencySymbol)}`}
                />
                <Row
                  label="Cash refunds"
                  value={`-${formatMoney(shift.cashRefundsCents, currency, currencySymbol)}`}
                />
                <div className="border-t pt-1.5 font-semibold">
                  <Row
                    label="Expected cash in drawer"
                    value={formatMoney(shift.expectedCashCents, currency, currencySymbol)}
                  />
                </div>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="pos-counted-cash">Counted cash ({currency})</Label>
                <Input
                  id="pos-counted-cash"
                  type="number"
                  step="0.01"
                  min="0"
                  className="tabular-nums"
                  value={countedCashInput}
                  onChange={(e) => setCountedCashInput(e.target.value)}
                  required
                />
                <div className="flex items-center justify-between text-xs tabular-nums">
                  <span className="text-muted-foreground">Over / short variance</span>
                  <span
                    className={cn(
                      'font-semibold',
                      closeVariancePreview === 0
                        ? 'text-success'
                        : closeVariancePreview > 0
                          ? 'text-primary'
                          : 'text-destructive',
                    )}
                  >
                    {closeVariancePreview > 0 ? '+' : ''}
                    {formatMoney(closeVariancePreview, currency, currencySymbol)}
                  </span>
                </div>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="pos-close-note">Closing note (optional)</Label>
                <Input
                  id="pos-close-note"
                  value={closeShiftNote}
                  onChange={(e) => setCloseShiftNote(e.target.value)}
                  placeholder="Handover note or discrepancy explanation"
                />
              </div>
              <DialogFooter>
                <Button type="button" variant="outline" onClick={() => setCloseShiftDialog(false)}>
                  Cancel
                </Button>
                <Button type="submit" disabled={shiftBusy}>
                  {shiftBusy ? 'Closing…' : 'Close drawer'}
                </Button>
              </DialogFooter>
            </form>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between text-sm">
      <span className="text-muted-foreground">{label}</span>
      <span className="font-medium">{value}</span>
    </div>
  );
}
