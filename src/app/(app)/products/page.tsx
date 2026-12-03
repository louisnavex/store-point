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
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { ArrowLeftRight, History } from 'lucide-react';
import { getCurrencySymbol } from '@/lib/utils';
import { QuickAddProductDialog } from './quick-add-dialog';
import { CategoryManagerDialog } from './category-manager-dialog';
import { ProductsClient, type BranchStockPeer, type ProductListItem } from './products-client';

export default async function ProductsPage({
  searchParams,
}: {
  searchParams: Promise<{ category?: string }>;
}) {
  const { storeId, roles, session } = await requireActiveStore();
  const root = await isRootUser(session);
  const store = storesRepo.byId(storeId)!;
  const allProducts = productsRepo.list(storeId);
  const allVariants = productsRepo.variantsForStore(storeId, false);
  const variantsByProductId = new Map<string, Array<{
    id: string;
    sku: string;
    name: string;
    priceDeltaCents: number;
    stockQty: number;
    active: boolean;
  }>>();
  for (const v of allVariants) {
    const list = variantsByProductId.get(v.productId) ?? [];
    list.push({
      id: v.id,
      sku: v.sku,
      name: v.name,
      priceDeltaCents: v.priceDeltaCents,
      stockQty: v.stockQty,
      active: v.active === 1,
    });
    variantsByProductId.set(v.productId, list);
  }
  const categories = categoriesRepo.list(storeId);
  const categoryById = new Map(categories.map((category) => [category.id, category]));
  const sp = await searchParams;
  const initialCategory =
    sp.category === 'uncategorized'
      ? 'uncategorized'
      : sp.category && categoryById.has(sp.category)
        ? sp.category
        : null;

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
  const networkStockMap = isMultiStore
    ? transfersRepo.networkStockForStore(
        storeId,
        authorizedReadStores.map((s) => s.id),
      )
    : new Map<string, BranchStockPeer[]>();
  const networkStockRecord: Record<string, BranchStockPeer[]> = {};
  for (const [sku, peers] of networkStockMap.entries()) {
    networkStockRecord[sku] = peers.map((peer) => ({
      storeName: peer.storeName,
      stockQty: peer.stockQty,
      trackStock: peer.trackStock,
    }));
  }

  const productItems: ProductListItem[] = allProducts.map((p) => {
    let images: string[] = [];
    try {
      const parsed = JSON.parse(p.onlineImagesJson || '[]') as unknown;
      if (Array.isArray(parsed)) {
        images = parsed.filter((v): v is string => typeof v === 'string').slice(0, 6);
      }
    } catch {
      images = [];
    }
    return {
      id: p.id,
      sku: p.sku,
      name: p.name,
      description: p.description,
      categoryId: p.categoryId ?? null,
      costCents: canSeeCost ? p.costCents : 0,
      sellCents: p.sellCents,
      stockQty: p.stockQty,
      lowStockThreshold: p.lowStockThreshold,
      active: p.active === 1,
      trackStock: p.trackStock === 1,
      onlinePublished: p.onlinePublished === 1,
      images,
      variants: variantsByProductId.get(p.id) ?? [],
    };
  });

  const productNameById = new Map(allProducts.map((p) => [p.id, p.name]));

  return (
    <div>
      <PageHeader
        title="Products"
        description={
          canSeeCost
            ? 'Cost, sell price, margin, and branch inventory are visible to you.'
            : 'Browse products, selling prices, and live stock levels.'
        }
        actions={
          canEdit || (canAdjust && canTransfer) ? (
            <>
              {canTransfer && (canAdjust || canEdit) && (
                <Button asChild variant="outline" size="sm" className="h-9 sm:h-10">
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
                    categories={categories.map(({ id, name, parentId }) => ({ id, name, parentId }))}
                    isManagerPlus={canSeeCost}
                  />
                </>
              )}
            </>
          ) : undefined
        }
      />

      <ProductsClient
        storeId={storeId}
        currency={store.currency}
        sym={sym}
        products={productItems}
        categories={categories.map(({ id, name, parentId, productCount }) => ({
          id,
          name,
          parentId,
          productCount,
        }))}
        networkStock={networkStockRecord}
        canSeeCost={canSeeCost}
        canEdit={canEdit}
        canAdjust={canAdjust}
        isMultiStore={isMultiStore}
        initialCategory={initialCategory}
      />

      {canAdjust && recentInventoryAudit.length > 0 && (
        <Card className="mt-4">
          <CardHeader className="pb-3">
            <CardTitle className="flex items-center gap-2 text-base">
              <History className="h-4 w-4 text-primary" /> Recent stock adjustments
            </CardTitle>
            <CardDescription>Immutable movement history for this store.</CardDescription>
          </CardHeader>
          <CardContent className="p-0">
            <div className="divide-y">
              {recentInventoryAudit.map((entry) => (
                <div key={entry.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-sm">
                  <div className="min-w-0">
                    <div className="font-medium">{productNameById.get(entry.productId) ?? 'Former product'}</div>
                    <div className="truncate text-xs tabular-nums text-muted-foreground">
                      {entry.reason} · {new Date(entry.createdAt).toLocaleString()}
                    </div>
                  </div>
                  <Badge variant={entry.delta > 0 ? 'success' : 'warning'} className="tabular-nums">
                    {entry.delta > 0 ? '+' : ''}
                    {entry.delta} · {entry.afterQty} total
                  </Badge>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
