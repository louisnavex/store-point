import Link from 'next/link';
import { redirect } from 'next/navigation';
import { can, isRootUser, requireActiveStore } from '@/lib/auth/guards';
import { Permission } from '@/lib/rbac';
import { multistoreRepo } from '@/lib/db/repositories/multistore.repo';
import { productsRepo } from '@/lib/db/repositories/products.repo';
import { storesRepo } from '@/lib/db/repositories/stores.repo';
import { transfersRepo } from '@/lib/db/repositories/transfers.repo';
import { getCurrencySymbol } from '@/lib/utils';
import { PageHeader } from '@/components/ui/page-header';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { ArrowLeftRight } from 'lucide-react';
import { TransfersClient, type TransferStoreOption } from './transfers-client';

export default async function TransfersPage() {
  const { storeId, roles, session } = await requireActiveStore();
  if (!can(roles, Permission.StockAdjust) && !can(roles, Permission.ProductsWrite)) {
    redirect('/dashboard');
  }

  const root = await isRootUser(session);
  const userId = session.userId!;
  const accessible = multistoreRepo.authorizedStoresWithPermission(userId, root, Permission.ProductsRead);

  const transferStores: TransferStoreOption[] = [];
  for (const opt of accessible) {
    const canAdjust = can(opt.roles, Permission.StockAdjust);
    const canWriteProducts = can(opt.roles, Permission.ProductsWrite);
    const canReadCost = can(opt.roles, Permission.ProductsReadCost);
    if (!canAdjust && !canWriteProducts) continue;
    const store = storesRepo.byId(opt.id);
    if (!store) continue;
    const products = productsRepo.list(opt.id).map((p) => ({
      id: p.id,
      sku: p.sku,
      name: p.name,
      description: p.description,
      stockQty: p.stockQty,
      sellCents: p.sellCents,
      costCents: canReadCost ? p.costCents : undefined,
      trackStock: p.trackStock,
      active: p.active,
    }));
    transferStores.push({
      id: store.id,
      name: store.name,
      currency: store.currency,
      currencySymbol: getCurrencySymbol(store.brandJson),
      canAdjust,
      canWriteProducts,
      canReadCost,
      products,
    });
  }

  const history = transfersRepo.listForStore(storeId, 50);

  return (
    <div>
      <PageHeader
        title="Inter-store transfers & catalog"
        description="Rebalance inventory between branches and sync product SKUs across your store network."
      />

      {transferStores.length < 2 ? (
        <Card>
          <CardContent className="p-6">
            <EmptyState
              icon={<ArrowLeftRight className="h-6 w-6" />}
              title="Two or more branches required"
              description={
                root
                  ? 'Create a second store from the Stores overview to start transferring stock or copying catalogs between branches.'
                  : 'You need inventory or product access in at least two stores to transfer stock between them.'
              }
              action={
                <Button asChild variant="outline">
                  <Link href="/stores">View stores</Link>
                </Button>
              }
            />
          </CardContent>
        </Card>
      ) : (
        <TransfersClient activeStoreId={storeId} stores={transferStores} history={history} />
      )}
    </div>
  );
}
