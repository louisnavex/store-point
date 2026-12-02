import Link from 'next/link';
import { isRootUser, requireActiveStore, can } from '@/lib/auth/guards';
import { Permission } from '@/lib/rbac';
import { productsRepo } from '@/lib/db/repositories/products.repo';
import { categoriesRepo } from '@/lib/db/repositories/categories.repo';
import { storesRepo } from '@/lib/db/repositories/stores.repo';
import { multistoreRepo } from '@/lib/db/repositories/multistore.repo';
import { transfersRepo } from '@/lib/db/repositories/transfers.repo';
import { PageHeader } from '@/components/ui/page-header';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { ArrowLeftRight, Boxes, History } from 'lucide-react';
import { formatMoney, marginPct, getCurrencySymbol } from '@/lib/utils';
import { QuickAddProductDialog } from './quick-add-dialog';
import { EditProductDialog } from './edit-product-dialog';
import { StockAdjustDialog } from './stock-adjust-dialog';
import { CategoryManagerDialog } from './category-manager-dialog';

export default async function ProductsPage({
  searchParams,
}: {
  searchParams: Promise<{ category?: string }>;
}) {
  const { storeId, roles, session } = await requireActiveStore();
  const root = await isRootUser(session);
  const store = storesRepo.byId(storeId)!;
  const allProducts = productsRepo.list(storeId);
  const categories = categoriesRepo.list(storeId);
  const categoryById = new Map(categories.map((category) => [category.id, category]));
  const sp = await searchParams;
  const categoryFilter =
    sp.category === 'uncategorized'
      ? 'uncategorized'
      : sp.category && categoryById.has(sp.category)
        ? sp.category
        : null;
  const products = categoryFilter
    ? categoryFilter === 'uncategorized'
      ? allProducts.filter((product) => !product.categoryId)
      : allProducts.filter((product) => product.categoryId === categoryFilter)
    : allProducts;
  const uncategorizedCount = allProducts.filter((product) => !product.categoryId).length;
  const activeCategory = categoryFilter && categoryFilter !== 'uncategorized' ? categoryById.get(categoryFilter) : null;
  const sym = getCurrencySymbol(store.brandJson);
  const canSeeCost = can(roles, Permission.ProductsReadCost);
  const canEdit = can(roles, Permission.ProductsWrite);
  const canAdjust = can(roles, Permission.StockAdjust);
  const recentInventoryAudit = canAdjust ? productsRepo.inventoryAudit(storeId, undefined, 8) : [];

  const authorizedReadStores = multistoreRepo.authorizedStoresWithPermission(
    session.userId!,
    root,
    Permission.ProductsRead,
  );
  const isMultiStore = authorizedReadStores.length > 1;
  const canTransfer =
    multistoreRepo.authorizedStoresWithPermission(session.userId!, root, Permission.StockAdjust).length > 1 ||
    multistoreRepo.authorizedStoresWithPermission(session.userId!, root, Permission.ProductsWrite).length > 1;
  const networkStock = isMultiStore
    ? transfersRepo.networkStockForStore(
        storeId,
        authorizedReadStores.map((s) => s.id),
      )
    : new Map();

  const chipBase =
    'inline-flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border px-3 text-xs font-medium transition-colors';
  const chipActive = 'border-primary bg-primary text-primary-foreground';
  const chipIdle = 'border-border bg-background text-muted-foreground hover:border-foreground/30 hover:text-foreground';

  return (
    <div>
      <PageHeader
        title="Products"
        description={
          canSeeCost
            ? 'Cost, sell price and margin are visible to you. Click any product to edit.'
            : 'Browse products, selling prices and stock levels.'
        }
        actions={
          canEdit || (canAdjust && canTransfer) ? (
            <>
              {canTransfer && (canAdjust || canEdit) && (
                <Button asChild variant="outline" size="sm">
                  <Link href="/transfers">
                    <ArrowLeftRight className="h-4 w-4" /> Transfers &amp; sync
                  </Link>
                </Button>
              )}
              {canEdit && (
                <>
                  <CategoryManagerDialog storeId={storeId} categories={categories} />
                  <QuickAddProductDialog
                    storeId={storeId}
                    categories={categories.map(({ id, name }) => ({ id, name }))}
                    isManagerPlus={canSeeCost}
                  />
                </>
              )}
            </>
          ) : undefined
        }
      />

      <div className="scroll-thin mb-4 flex flex-nowrap items-center gap-2 overflow-x-auto pb-1 sm:flex-wrap sm:overflow-visible">
        <Link href="/products" className={`${chipBase} ${categoryFilter ? chipIdle : chipActive}`}>
          All products <span className="tabular-nums opacity-70">{allProducts.length}</span>
        </Link>
        {categories.map((category) => (
          <Link
            key={category.id}
            href={`/products?category=${encodeURIComponent(category.id)}`}
            className={`${chipBase} ${categoryFilter === category.id ? chipActive : chipIdle}`}
          >
            {category.name} <span className="tabular-nums opacity-70">{category.productCount}</span>
          </Link>
        ))}
        {uncategorizedCount > 0 && (
          <Link
            href="/products?category=uncategorized"
            className={`${chipBase} ${categoryFilter === 'uncategorized' ? chipActive : chipIdle}`}
          >
            Uncategorized <span className="tabular-nums opacity-70">{uncategorizedCount}</span>
          </Link>
        )}
      </div>

      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base">
            {activeCategory
              ? `${activeCategory.name} · ${products.length}`
              : categoryFilter === 'uncategorized'
                ? `Uncategorized · ${products.length}`
                : products.length}{' '}
            product{products.length === 1 ? '' : 's'}
          </CardTitle>
          <CardDescription>
            {categories.length > 0
              ? 'Filter by category, then open a product to reassign it.'
              : 'Active products appear first. Create a category to group similar items.'}
          </CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          {products.length === 0 ? (
            <div className="p-6">
              <EmptyState
                icon={<Boxes className="h-6 w-6" />}
                title={allProducts.length === 0 ? 'No products yet' : 'No products in this category'}
                description={
                  allProducts.length === 0
                    ? canEdit
                      ? 'Get started by adding your first product.'
                      : 'When products are added by a manager they will appear here.'
                    : 'Choose another category, or edit a product to move it here.'
                }
                action={
                  canEdit && allProducts.length === 0 ? (
                    <QuickAddProductDialog
                      storeId={storeId}
                      categories={categories.map(({ id, name }) => ({ id, name }))}
                      isManagerPlus={canSeeCost}
                    />
                  ) : undefined
                }
              />
            </div>
          ) : (
            <Table className="min-w-[640px]">
              <TableHeader>
                <TableRow>
                  <TableHead>Product</TableHead>
                  {canSeeCost && <TableHead className="hidden text-right sm:table-cell">Cost</TableHead>}
                  <TableHead className="text-right">Price</TableHead>
                  {canSeeCost && <TableHead className="hidden text-right sm:table-cell">Margin</TableHead>}
                  <TableHead className="text-center">Stock</TableHead>
                  <TableHead>Status</TableHead>
                  {(canEdit || canAdjust) && <TableHead className="text-right">Actions</TableHead>}
                </TableRow>
              </TableHeader>
              <TableBody>
                {products.map((p) => {
                  const tracksStock = p.trackStock === 1;
                  const low = tracksStock && p.stockQty <= p.lowStockThreshold;
                  const out = tracksStock && p.stockQty <= 0;
                  const category = p.categoryId ? categoryById.get(p.categoryId) : null;
                  let productImages: string[] = [];
                  try {
                    const parsed = JSON.parse(p.onlineImagesJson || '[]') as unknown;
                    if (Array.isArray(parsed)) {
                      productImages = parsed.filter((v): v is string => typeof v === 'string').slice(0, 6);
                    }
                  } catch {
                    productImages = [];
                  }
                  return (
                    <TableRow key={p.id}>
                      <TableCell>
                        <div className="flex items-center gap-3">
                          <div className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-md border bg-muted text-xs font-semibold text-muted-foreground">
                            {productImages[0] ? (
                              // eslint-disable-next-line @next/next/no-img-element
                              <img src={productImages[0]} alt="" className="h-full w-full object-cover" />
                            ) : (
                              (p.name.trim()[0] ?? '?').toUpperCase()
                            )}
                          </div>
                          <div className="min-w-0">
                            <div className="truncate font-medium">{p.name}</div>
                            <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                              <span>SKU · {p.sku}</span>
                              {category ? (
                                <Badge variant="outline" className="px-2 py-0 text-[10px] font-medium">
                                  {category.name}
                                </Badge>
                              ) : (
                                <span className="text-[10px] uppercase tracking-wide opacity-70">Uncategorized</span>
                              )}
                              {productImages.length > 0 ? (
                                <span className="text-[10px] text-muted-foreground">
                                  · {productImages.length} photo{productImages.length === 1 ? '' : 's'}
                                </span>
                              ) : null}
                            </div>
                            {isMultiStore && (() => {
                              const peers = networkStock.get(p.sku.toLowerCase()) ?? [];
                              if (peers.length === 0) return null;
                              return (
                                <div className="mt-1 truncate text-[11px] tabular-nums text-muted-foreground">
                                  Other branches:{' '}
                                  {peers
                                    .slice(0, 3)
                                    .map((peer: { storeName: string; stockQty: number; trackStock: 0 | 1 }) =>
                                      peer.trackStock === 1 ? `${peer.storeName} (${peer.stockQty})` : peer.storeName,
                                    )
                                    .join(' · ')}
                                  {peers.length > 3 ? ` · +${peers.length - 3} more` : ''}
                                </div>
                              );
                            })()}
                          </div>
                        </div>
                      </TableCell>
                      {canSeeCost && (
                        <TableCell className="hidden text-right tabular-nums sm:table-cell">{formatMoney(p.costCents, store.currency, sym)}</TableCell>
                      )}
                      <TableCell className="text-right font-semibold tabular-nums">{formatMoney(p.sellCents, store.currency, sym)}</TableCell>
                      {canSeeCost && (
                        <TableCell className="hidden text-right tabular-nums sm:table-cell">
                          <span className={marginPct(p.costCents, p.sellCents) >= 30 ? 'text-success' : marginPct(p.costCents, p.sellCents) >= 15 ? 'text-amber-600' : 'text-destructive'}>
                            {marginPct(p.costCents, p.sellCents)}%
                          </span>
                        </TableCell>
                      )}
                      <TableCell className="text-center">
                        {!tracksStock ? (
                          <Badge variant="muted">Service</Badge>
                        ) : (
                          <Badge variant={out ? 'destructive' : low ? 'warning' : 'secondary'}>
                            {p.stockQty}
                          </Badge>
                        )}
                      </TableCell>
                      <TableCell>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <Badge variant={p.active ? 'success' : 'muted'}>
                            {p.active ? 'Active' : 'Inactive'}
                          </Badge>
                          {p.active === 1 && p.onlinePublished === 1 ? (
                            <Badge variant="outline" className="text-[10px]">
                              Online
                            </Badge>
                          ) : null}
                        </div>
                      </TableCell>
                      {(canEdit || canAdjust) && (
                        <TableCell className="text-right">
                          <div className="flex flex-wrap justify-end gap-2">
                            {canAdjust && tracksStock && <StockAdjustDialog storeId={storeId} productId={p.id} productName={p.name} currentQty={p.stockQty} />}
                            {canEdit && <EditProductDialog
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
                                active: p.active === 1,
                                trackStock: p.trackStock === 1,
                                images: productImages,
                              }}
                              storeId={storeId}
                              categories={categories.map(({ id, name }) => ({ id, name }))}
                              isManagerPlus={canSeeCost}
                            />}
                          </div>
                        </TableCell>
                      )}
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      {canAdjust && recentInventoryAudit.length > 0 && (
        <Card className="mt-4">
          <CardHeader className="pb-3">
            <CardTitle className="flex items-center gap-2 text-base"><History className="h-4 w-4 text-primary" /> Recent stock adjustments</CardTitle>
            <CardDescription>Immutable movement history for this store.</CardDescription>
          </CardHeader>
          <CardContent className="p-0">
            <div className="divide-y">
              {recentInventoryAudit.map((entry) => {
                const product = allProducts.find((item) => item.id === entry.productId);
                return <div key={entry.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-sm"><div className="min-w-0"><div className="font-medium">{product?.name ?? 'Former product'}</div><div className="truncate text-xs text-muted-foreground">{entry.reason} · {new Date(entry.createdAt).toLocaleString()}</div></div><Badge variant={entry.delta > 0 ? 'success' : 'warning'}>{entry.delta > 0 ? '+' : ''}{entry.delta} · {entry.afterQty} total</Badge></div>;
              })}
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
