'use client';

import * as React from 'react';
import { Boxes, Download, Search, X } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';
import { Input } from '@/components/ui/input';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { formatMoney, marginPct } from '@/lib/utils';
import { EditProductDialog } from './edit-product-dialog';
import { QuickAddProductDialog } from './quick-add-dialog';
import { StockAdjustDialog } from './stock-adjust-dialog';
import { BulkImportDialog } from './bulk-import-dialog';
import { StocktakeDialog } from './stocktake-dialog';
import type { ProductVariantInit } from './product-form';

export interface ProductListItem {
  id: string;
  sku: string;
  name: string;
  description: string;
  categoryId: string | null;
  costCents: number;
  sellCents: number;
  stockQty: number;
  lowStockThreshold: number;
  active: boolean;
  trackStock: boolean;
  onlinePublished: boolean;
  images: string[];
  variants?: ProductVariantInit[];
}

export interface ProductCategoryItem {
  id: string;
  name: string;
  parentId?: string | null;
  productCount: number;
}

export interface BranchStockPeer {
  storeName: string;
  stockQty: number;
  trackStock: 0 | 1;
}

type StatusFilter = 'all' | 'low' | 'out' | 'service' | 'online' | 'inactive';

export function ProductsClient({
  storeId,
  currency,
  sym,
  products,
  categories,
  networkStock,
  canSeeCost,
  canEdit,
  canAdjust,
  isMultiStore,
  initialCategory,
}: {
  storeId: string;
  currency: string;
  sym: string | undefined;
  products: ProductListItem[];
  categories: ProductCategoryItem[];
  networkStock: Record<string, BranchStockPeer[]>;
  canSeeCost: boolean;
  canEdit: boolean;
  canAdjust: boolean;
  isMultiStore: boolean;
  initialCategory: string | null;
}) {
  const [query, setQuery] = React.useState('');
  const [statusFilter, setStatusFilter] = React.useState<StatusFilter>('all');
  const [selectedCategory, setSelectedCategory] = React.useState<string | null>(initialCategory);

  const categoryById = React.useMemo(
    () => new Map(categories.map((c) => [c.id, c])),
    [categories],
  );
  const topCategories = React.useMemo(
    () => categories.filter((c) => !c.parentId),
    [categories],
  );
  const childrenByParent = React.useMemo(() => {
    const map = new Map<string, ProductCategoryItem[]>();
    for (const c of categories) {
      if (c.parentId) {
        const list = map.get(c.parentId) ?? [];
        list.push(c);
        map.set(c.parentId, list);
      }
    }
    return map;
  }, [categories]);

  const uncategorizedCount = React.useMemo(
    () => products.filter((p) => !p.categoryId).length,
    [products],
  );

  // Determine active top-level parent so subcategory row remains visible while browsing sub-items.
  const activeCategoryObj = selectedCategory && selectedCategory !== 'uncategorized'
    ? categoryById.get(selectedCategory) ?? null
    : null;
  const activeParentId = activeCategoryObj
    ? activeCategoryObj.parentId ?? activeCategoryObj.id
    : null;
  const visibleSubcategories = activeParentId
    ? childrenByParent.get(activeParentId) ?? []
    : [];

  // Roll up counts for parent categories (direct + subcategory products).
  const rolledCountByParent = React.useMemo(() => {
    const map = new Map<string, number>();
    for (const parent of topCategories) {
      const childIds = new Set((childrenByParent.get(parent.id) ?? []).map((c) => c.id));
      let count = 0;
      for (const p of products) {
        if (p.categoryId === parent.id || (p.categoryId && childIds.has(p.categoryId))) {
          count += 1;
        }
      }
      map.set(parent.id, count);
    }
    return map;
  }, [topCategories, childrenByParent, products]);

  const statusCounts = React.useMemo(() => {
    let low = 0;
    let out = 0;
    let service = 0;
    let online = 0;
    let inactive = 0;
    for (const p of products) {
      if (!p.trackStock) service += 1;
      if (p.trackStock && p.stockQty <= 0) out += 1;
      else if (p.trackStock && p.stockQty <= p.lowStockThreshold) low += 1;
      if (p.active && p.onlinePublished) online += 1;
      if (!p.active) inactive += 1;
    }
    return { all: products.length, low, out, service, online, inactive };
  }, [products]);

  const filteredProducts = React.useMemo(() => {
    const q = query.trim().toLowerCase();
    const activeChildren = selectedCategory && selectedCategory !== 'uncategorized'
      ? new Set((childrenByParent.get(selectedCategory) ?? []).map((c) => c.id))
      : null;

    return products.filter((p) => {
      // Category filter (selecting a parent shows its own + subcategory products)
      if (selectedCategory === 'uncategorized') {
        if (p.categoryId) return false;
      } else if (selectedCategory) {
        const matchesDirect = p.categoryId === selectedCategory;
        const matchesChild = activeChildren ? Boolean(p.categoryId && activeChildren.has(p.categoryId)) : false;
        if (!matchesDirect && !matchesChild) return false;
      }

      // Status filter
      if (statusFilter === 'low' && !(p.trackStock && p.stockQty > 0 && p.stockQty <= p.lowStockThreshold)) return false;
      if (statusFilter === 'out' && !(p.trackStock && p.stockQty <= 0)) return false;
      if (statusFilter === 'service' && p.trackStock) return false;
      if (statusFilter === 'online' && !(p.active && p.onlinePublished)) return false;
      if (statusFilter === 'inactive' && p.active) return false;

      if (!q) return true;
      const cat = p.categoryId ? categoryById.get(p.categoryId) : null;
      const parentCat = cat?.parentId ? categoryById.get(cat.parentId) : null;
      return (
        p.name.toLowerCase().includes(q) ||
        p.sku.toLowerCase().includes(q) ||
        p.description.toLowerCase().includes(q) ||
        (cat?.name.toLowerCase().includes(q) ?? false) ||
        (parentCat?.name.toLowerCase().includes(q) ?? false)
      );
    });
  }, [products, selectedCategory, statusFilter, query, childrenByParent, categoryById]);

  const categoryOptions = React.useMemo(
    () => categories.map(({ id, name, parentId }) => ({ id, name, parentId })),
    [categories],
  );

  function categoryLabel(categoryId: string | null): string | null {
    if (!categoryId) return null;
    const cat = categoryById.get(categoryId);
    if (!cat) return null;
    if (cat.parentId) {
      const parent = categoryById.get(cat.parentId);
      if (parent) return `${parent.name} › ${cat.name}`;
    }
    return cat.name;
  }

  const filterTabBase =
    'inline-flex h-9 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md px-3 text-xs font-medium transition-colors';

  return (
    <div className="space-y-4">
      {/* Search + Stock/Status Filters */}
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="relative w-full lg:max-w-xs">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search name, SKU, category…"
            className="pl-9 pr-9"
            aria-label="Search products"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery('')}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded p-1 text-muted-foreground hover:text-foreground"
              aria-label="Clear search"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>

        <div className="scroll-thin flex items-center gap-1 overflow-x-auto rounded-lg border bg-muted/40 p-1">
          {(
            [
              { id: 'all', label: 'All', count: statusCounts.all },
              { id: 'low', label: 'Low stock', count: statusCounts.low },
              { id: 'out', label: 'Out of stock', count: statusCounts.out },
              { id: 'online', label: 'Online', count: statusCounts.online },
              { id: 'service', label: 'Services', count: statusCounts.service },
              { id: 'inactive', label: 'Inactive', count: statusCounts.inactive },
            ] as const
          ).map((item) => {
            const active = statusFilter === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setStatusFilter(item.id)}
                className={`${filterTabBase} ${
                  active
                    ? 'bg-background text-foreground shadow-sm'
                    : 'text-muted-foreground hover:text-foreground'
                }`}
              >
                <span>{item.label}</span>
                <span className="tabular-nums opacity-70">{item.count}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Operational Actions: Export CSV, Import CSV, Batch Stocktake */}
      <div className="flex flex-wrap items-center justify-end gap-2">
        <Button asChild variant="outline" size="sm" className="h-9 gap-1.5">
          <a href="/api/products/export">
            <Download className="h-4 w-4" /> Export CSV
          </a>
        </Button>
        {canEdit && (
          <BulkImportDialog
            storeId={storeId}
            currency={currency}
            sym={sym}
            canSeeCost={canSeeCost}
          />
        )}
        {canAdjust && (
          <StocktakeDialog
            storeId={storeId}
            products={products.map((p) => ({
              id: p.id,
              sku: p.sku,
              name: p.name,
              stockQty: p.stockQty,
              trackStock: p.trackStock,
            }))}
          />
        )}
      </div>

      {/* Category & Subcategory Filter Strip */}
      {(topCategories.length > 0 || uncategorizedCount > 0) && (
        <div className="space-y-2">
          <div className="scroll-thin flex flex-nowrap items-center gap-1.5 overflow-x-auto pb-1 sm:flex-wrap sm:overflow-visible">
            <button
              type="button"
              onClick={() => setSelectedCategory(null)}
              className={`inline-flex h-9 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border px-3 text-xs font-medium transition-colors ${
                selectedCategory === null
                  ? 'border-primary bg-primary text-primary-foreground'
                  : 'border-border bg-background text-muted-foreground hover:text-foreground'
              }`}
            >
              <span>All categories</span>
              <span className="tabular-nums opacity-75">{products.length}</span>
            </button>
            {topCategories.map((cat) => {
              const isSelected = selectedCategory === cat.id || activeParentId === cat.id;
              const rolledCount = rolledCountByParent.get(cat.id) ?? cat.productCount;
              return (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => setSelectedCategory(cat.id)}
                  className={`inline-flex h-9 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border px-3 text-xs font-medium transition-colors ${
                    isSelected
                      ? 'border-primary bg-primary text-primary-foreground'
                      : 'border-border bg-background text-muted-foreground hover:text-foreground'
                  }`}
                >
                  <span>{cat.name}</span>
                  <span className="tabular-nums opacity-75">{rolledCount}</span>
                </button>
              );
            })}
            {uncategorizedCount > 0 && (
              <button
                type="button"
                onClick={() => setSelectedCategory('uncategorized')}
                className={`inline-flex h-9 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border px-3 text-xs font-medium transition-colors ${
                  selectedCategory === 'uncategorized'
                    ? 'border-primary bg-primary text-primary-foreground'
                    : 'border-border bg-background text-muted-foreground hover:text-foreground'
                }`}
              >
                <span>Uncategorized</span>
                <span className="tabular-nums opacity-75">{uncategorizedCount}</span>
              </button>
            )}
          </div>

          {visibleSubcategories.length > 0 && activeParentId && (
            <div className="scroll-thin flex flex-nowrap items-center gap-1.5 overflow-x-auto pl-2 pb-1 sm:flex-wrap sm:overflow-visible">
              <button
                type="button"
                onClick={() => setSelectedCategory(activeParentId)}
                className={`inline-flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md border px-2.5 text-xs font-medium transition-colors ${
                  selectedCategory === activeParentId
                    ? 'border-primary/60 bg-primary/10 text-primary'
                    : 'border-border/80 bg-muted/40 text-muted-foreground hover:text-foreground'
                }`}
              >
                All in {categoryById.get(activeParentId)?.name}
              </button>
              {visibleSubcategories.map((sub) => (
                <button
                  key={sub.id}
                  type="button"
                  onClick={() => setSelectedCategory(sub.id)}
                  className={`inline-flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md border px-2.5 text-xs font-medium transition-colors ${
                    selectedCategory === sub.id
                      ? 'border-primary/60 bg-primary/10 text-primary'
                      : 'border-border/80 bg-muted/40 text-muted-foreground hover:text-foreground'
                  }`}
                >
                  <span>{sub.name}</span>
                  <span className="tabular-nums opacity-75">{sub.productCount}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Catalog Card */}
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base tabular-nums">
            {activeCategoryObj
              ? `${categoryLabel(activeCategoryObj.id)} · ${filteredProducts.length}`
              : selectedCategory === 'uncategorized'
                ? `Uncategorized · ${filteredProducts.length}`
                : filteredProducts.length}{' '}
            product{filteredProducts.length === 1 ? '' : 's'}
          </CardTitle>
          <CardDescription>
            {products.length === 0
              ? 'Active products appear first. Create categories to group items across your POS and shop.'
              : 'Search by name or SKU, filter by stock state, or tap a product to edit or adjust inventory.'}
          </CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          {filteredProducts.length === 0 ? (
            <div className="p-6">
              <EmptyState
                icon={<Boxes className="h-6 w-6" />}
                title={products.length === 0 ? 'No products yet' : 'No matching products'}
                description={
                  products.length === 0
                    ? canEdit
                      ? 'Get started by adding your first product.'
                      : 'When products are added by a manager they will appear here.'
                    : 'Try clearing your search or choosing another stock or category filter.'
                }
                action={
                  products.length === 0 && canEdit ? (
                    <QuickAddProductDialog
                      storeId={storeId}
                      categories={categoryOptions}
                      isManagerPlus={canSeeCost}
                    />
                  ) : products.length > 0 ? (
                    <button
                      type="button"
                      onClick={() => {
                        setQuery('');
                        setStatusFilter('all');
                        setSelectedCategory(null);
                      }}
                      className="inline-flex h-9 items-center rounded-md border px-3 text-xs font-medium hover:bg-muted"
                    >
                      Reset filters
                    </button>
                  ) : undefined
                }
              />
            </div>
          ) : (
            <>
              {/* Mobile Cards */}
              <div className="divide-y md:hidden">
                {filteredProducts.map((p) => {
                  const low = p.trackStock && p.stockQty <= p.lowStockThreshold;
                  const out = p.trackStock && p.stockQty <= 0;
                  const catLabel = categoryLabel(p.categoryId);
                  const margin = marginPct(p.costCents, p.sellCents);
                  const peers = isMultiStore ? (networkStock[p.sku.toLowerCase()] ?? []) : [];
                  return (
                    <div key={p.id} className="space-y-3 p-4">
                      <div className="flex items-start gap-3">
                        <div className="flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-md border bg-muted text-xs font-semibold text-muted-foreground">
                          {p.images[0] ? (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img src={p.images[0]} alt="" className="h-full w-full object-cover" />
                          ) : (
                            (p.name.trim()[0] ?? '?').toUpperCase()
                          )}
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <div className="truncate text-sm font-semibold">{p.name}</div>
                              <div className="mt-0.5 truncate text-xs text-muted-foreground">
                                SKU {p.sku}
                                {catLabel ? ` · ${catLabel}` : ' · Uncategorized'}
                              </div>
                            </div>
                            <div className="shrink-0 text-right">
                              <div className="text-sm font-semibold tabular-nums">
                                {formatMoney(p.sellCents, currency, sym)}
                              </div>
                              {canSeeCost && (
                                <div className="text-[11px] tabular-nums text-muted-foreground">
                                  Cost {formatMoney(p.costCents, currency, sym)} ·{' '}
                                  <span
                                    className={
                                      margin >= 30
                                        ? 'text-success'
                                        : margin >= 15
                                          ? 'text-amber-600'
                                          : 'text-destructive'
                                    }
                                  >
                                    {margin}%
                                  </span>
                                </div>
                              )}
                            </div>
                          </div>

                          <div className="mt-2 flex flex-wrap items-center gap-1.5">
                            {!p.trackStock ? (
                              <Badge variant="muted">Service</Badge>
                            ) : (
                              <Badge variant={out ? 'destructive' : low ? 'warning' : 'secondary'} className="tabular-nums">
                                {p.stockQty} in stock
                              </Badge>
                            )}
                            <Badge variant={p.active ? 'success' : 'muted'}>
                              {p.active ? 'Active' : 'Inactive'}
                            </Badge>
                            {p.active && p.onlinePublished && (
                              <Badge variant="outline" className="text-[10px]">
                                Online
                              </Badge>
                            )}
                            {(p.variants?.length ?? 0) > 0 && (
                              <Badge variant="outline" className="text-[10px] tabular-nums">
                                {p.variants!.length} variant{p.variants!.length === 1 ? '' : 's'}
                              </Badge>
                            )}
                          </div>

                          {peers.length > 0 && (
                            <div className="mt-1.5 text-[11px] tabular-nums text-muted-foreground">
                              Other branches:{' '}
                              {peers
                                .slice(0, 3)
                                .map((peer) =>
                                  peer.trackStock === 1 ? `${peer.storeName} (${peer.stockQty})` : peer.storeName,
                                )
                                .join(' · ')}
                              {peers.length > 3 ? ` · +${peers.length - 3}` : ''}
                            </div>
                          )}
                        </div>
                      </div>

                      {(canEdit || canAdjust) && (
                        <div className="flex flex-wrap items-center gap-2 pt-0.5">
                          {canAdjust && p.trackStock && (
                            <StockAdjustDialog
                              storeId={storeId}
                              productId={p.id}
                              productName={p.name}
                              currentQty={p.stockQty}
                            />
                          )}
                          {canEdit && (
                            <EditProductDialog
                              product={{
                                id: p.id,
                                sku: p.sku,
                                name: p.name,
                                description: p.description,
                                categoryId: p.categoryId ?? '',
                                costCents: p.costCents,
                                sellCents: p.sellCents,
                                stockQty: p.stockQty,
                                lowStockThreshold: p.lowStockThreshold,
                                active: p.active,
                                trackStock: p.trackStock,
                                images: p.images,
                                variants: p.variants ?? [],
                              }}
                              storeId={storeId}
                              categories={categoryOptions}
                              isManagerPlus={canSeeCost}
                            />
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              {/* Desktop Table */}
              <div className="hidden md:block">
                <Table className="min-w-[640px]">
                  <TableHeader>
                    <TableRow>
                      <TableHead>Product</TableHead>
                      {canSeeCost && <TableHead className="text-right">Cost</TableHead>}
                      <TableHead className="text-right">Price</TableHead>
                      {canSeeCost && <TableHead className="text-right">Margin</TableHead>}
                      <TableHead className="text-center">Stock</TableHead>
                      <TableHead>Status</TableHead>
                      {(canEdit || canAdjust) && <TableHead className="text-right">Actions</TableHead>}
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {filteredProducts.map((p) => {
                      const low = p.trackStock && p.stockQty <= p.lowStockThreshold;
                      const out = p.trackStock && p.stockQty <= 0;
                      const catLabel = categoryLabel(p.categoryId);
                      const margin = marginPct(p.costCents, p.sellCents);
                      const peers = isMultiStore ? (networkStock[p.sku.toLowerCase()] ?? []) : [];
                      return (
                        <TableRow key={p.id}>
                          <TableCell>
                            <div className="flex items-center gap-3">
                              <div className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-md border bg-muted text-xs font-semibold text-muted-foreground">
                                {p.images[0] ? (
                                  // eslint-disable-next-line @next/next/no-img-element
                                  <img src={p.images[0]} alt="" className="h-full w-full object-cover" />
                                ) : (
                                  (p.name.trim()[0] ?? '?').toUpperCase()
                                )}
                              </div>
                              <div className="min-w-0">
                                <div className="truncate font-medium">{p.name}</div>
                                <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                                  <span>SKU {p.sku}</span>
                                  <span aria-hidden="true">·</span>
                                  <span>{catLabel ?? 'Uncategorized'}</span>
                                  {p.images.length > 0 && (
                                    <>
                                      <span aria-hidden="true">·</span>
                                      <span className="tabular-nums">
                                        {p.images.length} photo{p.images.length === 1 ? '' : 's'}
                                      </span>
                                    </>
                                  )}
                                  {(p.variants?.length ?? 0) > 0 && (
                                    <>
                                      <span aria-hidden="true">·</span>
                                      <span className="tabular-nums text-primary">
                                        {p.variants!.length} variant{p.variants!.length === 1 ? '' : 's'}
                                      </span>
                                    </>
                                  )}
                                </div>
                                {peers.length > 0 && (
                                  <div className="mt-1 truncate text-[11px] tabular-nums text-muted-foreground">
                                    Other branches:{' '}
                                    {peers
                                      .slice(0, 3)
                                      .map((peer) =>
                                        peer.trackStock === 1
                                          ? `${peer.storeName} (${peer.stockQty})`
                                          : peer.storeName,
                                      )
                                      .join(' · ')}
                                    {peers.length > 3 ? ` · +${peers.length - 3} more` : ''}
                                  </div>
                                )}
                              </div>
                            </div>
                          </TableCell>
                          {canSeeCost && (
                            <TableCell className="text-right tabular-nums">
                              {formatMoney(p.costCents, currency, sym)}
                            </TableCell>
                          )}
                          <TableCell className="text-right font-semibold tabular-nums">
                            {formatMoney(p.sellCents, currency, sym)}
                          </TableCell>
                          {canSeeCost && (
                            <TableCell className="text-right tabular-nums">
                              <span
                                className={
                                  margin >= 30
                                    ? 'text-success'
                                    : margin >= 15
                                      ? 'text-amber-600'
                                      : 'text-destructive'
                                }
                              >
                                {margin}%
                              </span>
                            </TableCell>
                          )}
                          <TableCell className="text-center">
                            {!p.trackStock ? (
                              <Badge variant="muted">Service</Badge>
                            ) : (
                              <Badge variant={out ? 'destructive' : low ? 'warning' : 'secondary'} className="tabular-nums">
                                {p.stockQty}
                              </Badge>
                            )}
                          </TableCell>
                          <TableCell>
                            <div className="flex flex-wrap items-center gap-1.5">
                              <Badge variant={p.active ? 'success' : 'muted'}>
                                {p.active ? 'Active' : 'Inactive'}
                              </Badge>
                              {p.active && p.onlinePublished ? (
                                <Badge variant="outline" className="text-[10px]">
                                  Online
                                </Badge>
                              ) : null}
                            </div>
                          </TableCell>
                          {(canEdit || canAdjust) && (
                            <TableCell className="text-right">
                              <div className="flex flex-wrap justify-end gap-2">
                                {canAdjust && p.trackStock && (
                                  <StockAdjustDialog
                                    storeId={storeId}
                                    productId={p.id}
                                    productName={p.name}
                                    currentQty={p.stockQty}
                                  />
                                )}
                                {canEdit && (
                                  <EditProductDialog
                                    product={{
                                      id: p.id,
                                      sku: p.sku,
                                      name: p.name,
                                      description: p.description,
                                      categoryId: p.categoryId ?? '',
                                      costCents: p.costCents,
                                      sellCents: p.sellCents,
                                      stockQty: p.stockQty,
                                      lowStockThreshold: p.lowStockThreshold,
                                      active: p.active,
                                      trackStock: p.trackStock,
                                      images: p.images,
                                      variants: p.variants ?? [],
                                    }}
                                    storeId={storeId}
                                    categories={categoryOptions}
                                    isManagerPlus={canSeeCost}
                                  />
                                )}
                              </div>
                            </TableCell>
                          )}
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              </div>
            </>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
