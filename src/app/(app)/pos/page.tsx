import { redirect } from 'next/navigation';
import { requireActiveStore, can } from '@/lib/auth/guards';
import { Permission } from '@/lib/rbac';
import { productsRepo } from '@/lib/db/repositories/products.repo';
import { categoriesRepo } from '@/lib/db/repositories/categories.repo';
import { customersRepo } from '@/lib/db/repositories/customers.repo';
import { salesRepo } from '@/lib/db/repositories/sales.repo';
import { storesRepo } from '@/lib/db/repositories/stores.repo';
import { getCurrencySymbol } from '@/lib/utils';
import { PageHeader } from '@/components/ui/page-header';
import { PosClient } from './pos-client';

function firstProductImage(rawJson: string): string | null {
  try {
    const parsed = JSON.parse(rawJson || '[]') as unknown;
    if (!Array.isArray(parsed)) return null;
    const first = parsed.find((v): v is string => typeof v === 'string' && v.trim().length > 0);
    return first ?? null;
  } catch {
    return null;
  }
}

export default async function PosPage() {
  const { storeId, roles } = await requireActiveStore();

  if (!can(roles, Permission.SalesCreate)) {
    redirect('/dashboard');
  }

  const store = storesRepo.byId(storeId)!;
  const products = productsRepo.list(storeId);
  const variants = productsRepo.variantsForStore(storeId, true);
  const categories = categoriesRepo.list(storeId);
  const categoryNameById = new Map(categories.map((c) => [c.id, c.name]));
  const customers = customersRepo.list(storeId);
  const activeShift = salesRepo.activeShift(storeId) ?? null;
  const shiftCash = activeShift
    ? salesRepo.expectedCashForShift(storeId, activeShift.openedAt, activeShift.openingFloatCents)
    : null;
  const sym = getCurrencySymbol(store.brandJson);

  return (
    <div>
      <PageHeader
        title="Cash Register"
        description="Search products, scan SKUs, manage held carts, and complete single or split-tender sales."
      />
      <PosClient
        storeId={storeId}
        currency={store.currency}
        currencySymbol={sym}
        canCreateCustomer={can(roles, Permission.CustomersWrite)}
        canViewCashup={can(roles, Permission.ReportsCashup)}
        initialShift={
          activeShift && shiftCash
            ? {
                id: activeShift.id,
                cashierName: activeShift.cashierName,
                openingFloatCents: activeShift.openingFloatCents,
                cashSalesCents: shiftCash.cashSalesCents,
                cashRefundsCents: shiftCash.cashRefundsCents,
                expectedCashCents: shiftCash.expectedCashCents,
                openedAt: activeShift.openedAt,
                note: activeShift.note,
              }
            : null
        }
        categories={categories.map((c) => ({
          id: c.id,
          name: c.name,
        }))}
        products={products.map((p) => ({
          id: p.id,
          sku: p.sku,
          name: p.name,
          description: p.description,
          categoryId: p.categoryId ?? null,
          categoryName: p.categoryId ? (categoryNameById.get(p.categoryId) ?? null) : null,
          imageUrl: firstProductImage(p.onlineImagesJson),
          sellCents: p.sellCents,
          stockQty: p.stockQty,
          lowStockThreshold: p.lowStockThreshold,
          active: p.active,
          trackStock: p.trackStock,
        }))}
        variants={variants.map((v) => ({
          id: v.id,
          productId: v.productId,
          sku: v.sku,
          name: v.name,
          priceDeltaCents: v.priceDeltaCents,
          stockQty: v.stockQty,
        }))}
        customers={customers.map((c) => ({
          id: c.id,
          name: c.name,
          phone: c.phone,
        }))}
      />
    </div>
  );
}
