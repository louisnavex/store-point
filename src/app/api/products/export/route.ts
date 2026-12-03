import { NextResponse } from 'next/server';
import { can, requireActiveStore } from '@/lib/auth/guards';
import { Permission } from '@/lib/rbac';
import { buildCsv } from '@/lib/csv';
import { categoriesRepo } from '@/lib/db/repositories/categories.repo';
import { productsRepo } from '@/lib/db/repositories/products.repo';
import { storesRepo } from '@/lib/db/repositories/stores.repo';

function money(cents: number): string {
  return (cents / 100).toFixed(2);
}

export async function GET() {
  const { storeId, roles } = await requireActiveStore();
  if (!can(roles, Permission.ProductsRead)) {
    return new NextResponse('Forbidden', { status: 403 });
  }

  const store = storesRepo.byId(storeId);
  if (!store) return new NextResponse('Not found', { status: 404 });

  const canSeeCost = can(roles, Permission.ProductsReadCost);
  const products = productsRepo.list(storeId);
  const categories = categoriesRepo.list(storeId);
  const categoryNameById = new Map(categories.map((c) => [c.id, c.name]));

  const headers = [
    'SKU',
    'Name',
    'Description',
    'Category',
    ...(canSeeCost ? [`Cost (${store.currency})`] : []),
    `Sell (${store.currency})`,
    'Stock Qty',
    'Low Stock Threshold',
    'Active',
    'Track Stock',
  ];

  const rows = products.map((p) => [
    p.sku,
    p.name,
    p.description,
    p.categoryId ? (categoryNameById.get(p.categoryId) ?? '') : '',
    ...(canSeeCost ? [money(p.costCents)] : []),
    money(p.sellCents),
    p.stockQty,
    p.lowStockThreshold,
    p.active === 1 ? 'yes' : 'no',
    p.trackStock === 1 ? 'yes' : 'no',
  ]);

  const csv = `\ufeff${buildCsv(headers, rows)}`;
  const stamp = new Date().toISOString().slice(0, 10);

  return new NextResponse(csv, {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="products-${stamp}.csv"`,
      'Cache-Control': 'no-store',
    },
  });
}
