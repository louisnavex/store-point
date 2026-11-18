'use client';

import * as React from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { setProductOnline } from './actions';
import { StorefrontProductRow, type StorefrontProductRowData } from './storefront-product-row';

export function ProductPublishList({
  storeId,
  products,
}: {
  storeId: string;
  products: StorefrontProductRowData[];
}) {
  const router = useRouter();
  const [state, setState] = React.useState<Record<string, boolean>>(() =>
    Object.fromEntries(products.map((product) => [product.id, product.onlinePublished === 1])),
  );
  const [busyId, setBusyId] = React.useState<string | null>(null);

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
    router.refresh();
  }

  if (products.length === 0) {
    return <p className="text-sm text-muted-foreground">Add products to your catalog first.</p>;
  }

  return (
    <ul className="divide-y">
      {products.map((product) => {
        const published = state[product.id] ?? false;
        return (
          <li key={product.id} className="py-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="truncate text-sm font-medium">{product.name}</div>
                <div className="text-xs text-muted-foreground">
                  {product.sku} · {product.stockQty} in stock
                  {product.active === 0 ? ' · inactive (hidden)' : ''}
                </div>
              </div>
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={published}
                  disabled={busyId === product.id || product.active === 0}
                  onChange={(event) => toggle(product, event.target.checked)}
                />
                {published ? 'Listed online' : 'Hidden'}
              </label>
            </div>
            <ul className="mt-1 divide-y">
              <StorefrontProductRow storeId={storeId} product={product} />
            </ul>
          </li>
        );
      })}
    </ul>
  );
}
