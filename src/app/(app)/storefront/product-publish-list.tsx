'use client';

import * as React from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { Search, X } from 'lucide-react';
import { Input } from '@/components/ui/input';
import { setProductOnline } from './actions';
import { StorefrontProductRow, type StorefrontProductRowData } from './storefront-product-row';

type ProductFilter = 'all' | 'listed' | 'hidden' | 'featured' | 'needs-photos';

function hasImages(rawJson: string): boolean {
  try {
    const parsed = JSON.parse(rawJson || '[]') as unknown;
    return Array.isArray(parsed) && parsed.some((v) => typeof v === 'string' && v.trim().length > 0);
  } catch {
    return false;
  }
}

export function ProductPublishList({
  storeId,
  products,
  canManage = true,
}: {
  storeId: string;
  products: StorefrontProductRowData[];
  canManage?: boolean;
}) {
  const router = useRouter();
  const [state, setState] = React.useState<Record<string, boolean>>(() =>
    Object.fromEntries(products.map((product) => [product.id, product.onlinePublished === 1])),
  );
  const [busyId, setBusyId] = React.useState<string | null>(null);
  const [query, setQuery] = React.useState('');
  const [filter, setFilter] = React.useState<ProductFilter>('all');

  async function toggle(product: StorefrontProductRowData, next: boolean) {
    setBusyId(product.id);
    setState((current) => ({ ...current, [product.id]: next }));
    const result = await setProductOnline(storeId, product.id, next);
    setBusyId(null);
    if ('error' in result) {
      setState((current) => ({ ...current, [product.id]: !next }));
      toast.error(result.error);
      return;
    }
    toast.success(next ? `${product.name} listed online` : `${product.name} hidden from storefront`);
    router.refresh();
  }

  const counts = React.useMemo(() => {
    let listed = 0;
    let hidden = 0;
    let featured = 0;
    let needsPhotos = 0;
    for (const p of products) {
      const isPub = state[p.id] ?? p.onlinePublished === 1;
      if (isPub) listed += 1;
      else hidden += 1;
      if (p.onlineFeatured === 1) featured += 1;
      if (!hasImages(p.onlineImagesJson)) needsPhotos += 1;
    }
    return { all: products.length, listed, hidden, featured, needsPhotos };
  }, [products, state]);

  const filtered = React.useMemo(() => {
    const q = query.trim().toLowerCase();
    return products.filter((p) => {
      const isPub = state[p.id] ?? p.onlinePublished === 1;
      if (filter === 'listed' && !isPub) return false;
      if (filter === 'hidden' && isPub) return false;
      if (filter === 'featured' && p.onlineFeatured !== 1) return false;
      if (filter === 'needs-photos' && hasImages(p.onlineImagesJson)) return false;
      if (!q) return true;
      return p.name.toLowerCase().includes(q) || p.sku.toLowerCase().includes(q);
    });
  }, [products, query, filter, state]);

  if (products.length === 0) {
    return <p className="text-sm text-muted-foreground">Add products to your catalog first.</p>;
  }

  const filterTabs: Array<{ id: ProductFilter; label: string; count: number }> = [
    { id: 'all', label: 'All', count: counts.all },
    { id: 'listed', label: 'Listed', count: counts.listed },
    { id: 'hidden', label: 'Hidden', count: counts.hidden },
    { id: 'featured', label: 'Featured', count: counts.featured },
    { id: 'needs-photos', label: 'Needs photos', count: counts.needsPhotos },
  ];

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="scroll-thin flex flex-nowrap items-center gap-1.5 overflow-x-auto pb-1">
          {filterTabs.map((tab) => {
            const active = filter === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setFilter(tab.id)}
                className={`inline-flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border px-3 text-xs font-medium transition ${
                  active
                    ? 'border-primary bg-primary text-primary-foreground'
                    : 'border-border bg-background text-muted-foreground hover:text-foreground'
                }`}
              >
                <span>{tab.label}</span>
                <span className="tabular-nums opacity-75">{tab.count}</span>
              </button>
            );
          })}
        </div>

        <div className="relative w-full sm:w-64">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search name or SKU…"
            className="pl-9 pr-8"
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

      {filtered.length === 0 ? (
        <p className="py-6 text-center text-sm text-muted-foreground">
          No products match that filter.
        </p>
      ) : (
        <ul className="divide-y">
          {filtered.map((product) => (
            <StorefrontProductRow
              key={product.id}
              storeId={storeId}
              product={product}
              canManage={canManage}
              published={state[product.id] ?? false}
              toggleBusy={busyId === product.id}
              onTogglePublished={canManage ? (next) => toggle(product, next) : undefined}
            />
          ))}
        </ul>
      )}
    </div>
  );
}
