'use client';
import * as React from 'react';
import { useMemo, useState } from 'react';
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
  X,
  CheckCircle2,
} from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { cn, formatMoney } from '@/lib/utils';
import { checkout } from './actions';
import { SelectInput } from '@/components/ui/select';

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

interface CategoryLite {
  id: string;
  name: string;
}

interface CustomerLite {
  id: string;
  name: string;
  phone: string;
}

interface Props {
  storeId: string;
  currency: string;
  currencySymbol?: string;
  categories?: CategoryLite[];
  products: ProductLite[];
  customers: CustomerLite[];
}

interface CartLine {
  productId: string;
  qty: number;
}

export function PosClient({
  storeId: _storeId,
  currency,
  currencySymbol,
  categories = [],
  products,
  customers,
}: Props) {
  const router = useRouter();
  const [query, setQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<string>('all');
  const [cart, setCart] = useState<CartLine[]>([]);
  const [customerId, setCustomerId] = useState<string>('');
  const [paymentMethod, setPaymentMethod] = useState<'cash' | 'mobile' | 'card' | 'other'>('cash');
  const [discount, setDiscount] = useState<string>('');
  const [busy, setBusy] = useState(false);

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
      .filter(
        (p) =>
          p.name.toLowerCase().includes(q) ||
          p.sku.toLowerCase().includes(q) ||
          p.description.toLowerCase().includes(q) ||
          (p.categoryName?.toLowerCase().includes(q) ?? false),
      )
      .slice(0, 24);
  }, [products, query, selectedCategory]);

  const cartDetailed = cart.map((line) => {
    const p = products.find((x) => x.id === line.productId)!;
    return {
      ...line,
      name: p.name,
      sku: p.sku,
      unitCents: p.sellCents,
      stockQty: p.stockQty,
      subtotal: line.qty * p.sellCents,
    };
  });
  const subtotal = cartDetailed.reduce((a, l) => a + l.subtotal, 0);
  const discountCents = Math.max(0, Math.round(Number(discount || 0) * 100)) || 0;
  const total = Math.max(0, subtotal - discountCents);
  const totalUnits = cart.reduce((sum, l) => sum + l.qty, 0);

  function add(p: ProductLite) {
    if (!p.active) {
      toast.error(`${p.name} is inactive`);
      return;
    }
    const isService = p.trackStock === 0;
    if (!isService && p.stockQty <= 0) {
      toast.error(`${p.name} is out of stock`);
      return;
    }
    setCart((c) => {
      const found = c.find((l) => l.productId === p.id);
      if (found) {
        if (!isService && found.qty + 1 > p.stockQty) {
          toast.error(`Only ${p.stockQty} in stock for ${p.name}`);
          return c;
        }
        return c.map((l) => (l.productId === p.id ? { ...l, qty: l.qty + 1 } : l));
      }
      return [...c, { productId: p.id, qty: 1 }];
    });
  }
  function inc(productId: string) {
    setCart((c) =>
      c.map((l) => {
        if (l.productId !== productId) return l;
        const p = products.find((x) => x.id === productId)!;
        if (p.trackStock === 1 && l.qty + 1 > p.stockQty) {
          toast.error(`Only ${p.stockQty} in stock`);
          return l;
        }
        return { ...l, qty: l.qty + 1 };
      }),
    );
  }
  function dec(productId: string) {
    setCart((c) =>
      c
        .map((l) => (l.productId === productId ? { ...l, qty: l.qty - 1 } : l))
        .filter((l) => l.qty > 0),
    );
  }
  function remove(productId: string) {
    setCart((c) => c.filter((l) => l.productId !== productId));
  }
  function clearAll() {
    setCart([]);
    setDiscount('');
    setCustomerId('');
  }

  async function doCheckout() {
    if (cart.length === 0) {
      toast.error('Cart is empty');
      return;
    }
    setBusy(true);
    const fd = new FormData();
    fd.append('paymentMethod', paymentMethod);
    if (customerId) fd.append('customerId', customerId);
    if (discountCents) fd.append('discountCents', String(discountCents));
    fd.append('lines', JSON.stringify(cart));
    // Generate a v7 idempotency key client-side so retries don't double-charge.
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

  const cartInnerUI = (
    <>
      {/* Customer */}
      <div className="rounded-md border bg-muted/30 p-3">
        <div className="mb-1.5 flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
          <User2 className="h-3.5 w-3.5" /> Walk-in customer?
        </div>
        <SelectInput
          value={customerId || '__walkin__'}
          onValueChange={(v) => setCustomerId(v === '__walkin__' ? '' : v)}
          options={[
            { value: '__walkin__', label: 'Walk-in (no customer)' },
            ...customers.map((c) => ({
              value: c.id,
              label: `${c.name}${c.phone ? ' · ' + c.phone : ''}`,
            })),
          ]}
        />
      </div>

      {/* Lines */}
      <ul className="flex-1 divide-y overflow-y-auto scroll-thin">
        {cartDetailed.length === 0 && (
          <li className="py-8 text-center text-sm text-muted-foreground">
            Tap any product above to add it.
          </li>
        )}
        {cartDetailed.map((l) => (
          <li key={l.productId} className="flex items-center justify-between gap-2 py-2.5">
            <div className="min-w-0">
              <div className="truncate text-sm font-medium">{l.name}</div>
              <div className="text-xs text-muted-foreground tabular-nums">
                {formatMoney(l.unitCents, currency, currencySymbol)} × {l.qty} = {formatMoney(l.subtotal, currency, currencySymbol)}
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-1">
              <Button size="icon" variant="outline" onClick={() => dec(l.productId)} aria-label={`Remove one ${l.name}`}>
                <Minus className="h-3.5 w-3.5" />
              </Button>
              <span className="w-7 text-center text-sm font-medium tabular-nums">{l.qty}</span>
              <Button size="icon" variant="outline" onClick={() => inc(l.productId)} aria-label={`Add one ${l.name}`}>
                <Plus className="h-3.5 w-3.5" />
              </Button>
              <Button size="icon" variant="ghost" onClick={() => remove(l.productId)} aria-label={`Remove ${l.name}`}>
                <Trash2 className="h-3.5 w-3.5 text-destructive" />
              </Button>
            </div>
          </li>
        ))}
      </ul>

      {/* Totals */}
      <div className="space-y-2 border-t pt-3 text-sm">
        <Row label="Subtotal" value={formatMoney(subtotal, currency, currencySymbol)} />
        <div>
          <div className="mb-1 flex items-center justify-between gap-2">
            <span className="text-xs text-muted-foreground">Discount — reduce total by this amount</span>
            <Input
              className="h-9 w-24 text-right"
              type="number"
              step="0.01"
              min="0"
              placeholder="0.00"
              value={discount}
              onChange={(e) => setDiscount(e.target.value)}
            />
          </div>
          <Row label="Discount" value={`-${formatMoney(discountCents, currency, currencySymbol)}`} />
        </div>

        <div className="pt-1">
          <div className="mb-1 text-xs uppercase tracking-wide text-muted-foreground">Payment</div>
          <SelectInput
            value={paymentMethod}
            onValueChange={(v) => setPaymentMethod(v as typeof paymentMethod)}
            options={[
              { value: 'cash', label: 'Cash' },
              { value: 'mobile', label: 'Mobile money' },
              { value: 'card', label: 'Card' },
              { value: 'other', label: 'Other' },
            ]}
          />
        </div>
        <div className="flex items-center justify-between border-t pt-3 text-lg font-semibold">
          <span>Total</span>
          <span className="tabular-nums">{formatMoney(total, currency, currencySymbol)}</span>
        </div>
      </div>

      <Button onClick={doCheckout} disabled={busy || cart.length === 0} size="lg" className="w-full">
        <CheckCircle2 className="h-4 w-4" />
        {busy ? 'Saving…' : `Complete sale · ${formatMoney(total, currency, currencySymbol)}`}
      </Button>
    </>
  );

  return (
    <>
      <div className="grid gap-4 pb-24 lg:grid-cols-[1fr_22rem] lg:gap-6 lg:pb-0">
        {/* Product area */}
        <Card className="min-w-0">
          <CardHeader className="flex flex-col gap-3 pb-3">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <CardTitle className="text-base">Products</CardTitle>
              <div className="relative w-full sm:max-w-sm">
                <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                <Input
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search name, SKU, or category…"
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
                  const inCart = cart.find((l) => l.productId === p.id)?.qty ?? 0;
                  return (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => add(p)}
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
                        <p className="hidden line-clamp-2 text-xs text-muted-foreground sm:block">{p.description}</p>
                      )}
                      <div className="mt-auto flex w-full flex-wrap items-center justify-between gap-1.5 pt-0.5">
                        <span className="text-sm font-bold tabular-nums sm:text-base">
                          {formatMoney(p.sellCents, currency, currencySymbol)}
                        </span>
                        <div className="flex items-center gap-1">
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

        {/* Desktop Cart (hidden on mobile) */}
        <Card className="hidden flex-col lg:flex">
          <CardHeader className="flex flex-row items-center justify-between pb-3">
            <CardTitle className="flex items-center gap-2 text-base">
              <ShoppingCart className="h-4 w-4" /> Cart ({totalUnits})
            </CardTitle>
            {cart.length > 0 && (
              <Button variant="ghost" size="sm" onClick={clearAll}>
                <X className="h-4 w-4" /> Clear
              </Button>
            )}
          </CardHeader>
          <CardContent className="flex flex-1 flex-col gap-3">
            {cartInnerUI}
          </CardContent>
        </Card>
      </div>

      {/* Mobile cart button + bottom sheet (hidden on desktop) */}
      <div className="fixed bottom-0 left-0 right-0 z-40 border-t bg-background/95 px-3 pt-2.5 pb-[max(0.75rem,env(safe-area-inset-bottom))] backdrop-blur lg:hidden">
        <Dialog>
          <DialogTrigger asChild>
            <Button size="lg" className="w-full shadow-lg">
              <ShoppingCart className="h-4 w-4" />
              Cart ({totalUnits}){cart.length > 0 && <> · {formatMoney(total, currency, currencySymbol)}</>}
            </Button>
          </DialogTrigger>
          <DialogContent
            showClose={false}
            className="gap-0 sm:inset-x-0 sm:bottom-0 sm:top-auto sm:max-h-[88dvh] sm:max-w-full sm:translate-x-0 sm:translate-y-0 sm:rounded-b-none sm:rounded-t-xl sm:p-4"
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
            <div className="flex flex-1 flex-col gap-3">
              {cartInnerUI}
            </div>
          </DialogContent>
        </Dialog>
      </div>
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
