import Link from 'next/link';
import { redirect } from 'next/navigation';
import { requireActiveStore, can } from '@/lib/auth/guards';
import { Permission } from '@/lib/rbac';
import { procurementRepo } from '@/lib/db/repositories/procurement.repo';
import { productsRepo } from '@/lib/db/repositories/products.repo';
import { storesRepo } from '@/lib/db/repositories/stores.repo';
import { PageHeader } from '@/components/ui/page-header';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { formatMoney, getCurrencySymbol } from '@/lib/utils';
import { Banknote, ClipboardList, PackageCheck, Truck } from 'lucide-react';
import { CreateOrderDialog } from './create-order-dialog';
import { PurchasesClient } from './purchases-client';

export default async function PurchasesPage() {
  const { storeId, roles } = await requireActiveStore();
  if (!can(roles, Permission.ProcurementRead)) redirect('/dashboard');

  const store = storesRepo.byId(storeId)!;
  const sym = getCurrencySymbol(store.brandJson);
  const summary = procurementRepo.summary(storeId);
  const suggestions = procurementRepo.reorderSuggestions(storeId);
  const orders = procurementRepo.listPurchaseOrders(storeId);
  const suppliers = procurementRepo.listSuppliers(storeId).map((supplier) => ({
    id: supplier.id,
    name: supplier.name,
  }));
  const products = productsRepo
    .list(storeId)
    .filter((product) => product.active === 1 && product.trackStock === 1)
    .map((product) => ({
      id: product.id,
      name: product.name,
      sku: product.sku,
      costCents: product.costCents,
      stockQty: product.stockQty,
      lowStockThreshold: product.lowStockThreshold,
    }));

  const canManage = can(roles, Permission.ProcurementManage);

  return (
    <div>
      <PageHeader
        title="Purchases & suppliers"
        description="Order stock, receive it into inventory, and track what you still owe suppliers — all tied to the finance ledger."
        actions={
          <>
            <Button asChild variant="outline">
              <Link href="/suppliers">
                <Truck className="h-4 w-4" /> Suppliers
              </Link>
            </Button>
            {canManage && (
              <CreateOrderDialog
                storeId={storeId}
                suppliers={suppliers}
                products={products}
                currency={store.currency}
                currencySymbol={sym}
              />
            )}
          </>
        }
      />

      <div className="mb-6 grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
        <Stat
          title="Open orders"
          value={String(summary.openOrders)}
          subtitle={`${summary.supplierCount} active supplier${summary.supplierCount === 1 ? '' : 's'}`}
          icon={<ClipboardList className="h-5 w-5" />}
        />
        <Stat
          title="On order"
          value={formatMoney(summary.openValueCents, store.currency, sym)}
          subtitle="Not yet received"
          icon={<PackageCheck className="h-5 w-5" />}
        />
        <Stat
          title="Supplier payables"
          value={formatMoney(summary.payablesCents, store.currency, sym)}
          subtitle="Received but unpaid"
          tone={summary.payablesCents > 0 ? 'warning' : 'success'}
          icon={<Banknote className="h-5 w-5" />}
        />
        <Stat
          title="Received this month"
          value={formatMoney(summary.receivedThisMonthCents, store.currency, sym)}
          subtitle="At purchase cost"
          icon={<Truck className="h-5 w-5" />}
        />
      </div>

      <PurchasesClient
        orders={orders}
        suggestions={suggestions}
        currency={store.currency}
        currencySymbol={sym}
        canManage={canManage}
      />
    </div>
  );
}

function Stat({
  title,
  value,
  subtitle,
  icon,
  tone = 'default',
}: {
  title: string;
  value: string;
  subtitle: string;
  icon: React.ReactNode;
  tone?: 'default' | 'primary' | 'success' | 'warning' | 'destructive';
}) {
  const ring = {
    default: 'bg-muted text-foreground',
    primary: 'bg-primary/15 text-primary',
    success: 'bg-success/15 text-success',
    warning: 'bg-amber-100 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300',
    destructive: 'bg-destructive/15 text-destructive',
  }[tone];
  return (
    <Card>
      <CardContent className="flex items-start justify-between gap-2 p-4 sm:p-5">
        <div className="min-w-0">
          <div className="truncate text-[11px] uppercase tracking-wide text-muted-foreground sm:text-xs">{title}</div>
          <div className="mt-1 break-words text-xl font-semibold tracking-tight tabular-nums sm:text-2xl">{value}</div>
          <div className="mt-1 text-[11px] text-muted-foreground sm:text-xs">{subtitle}</div>
        </div>
        <div className={`hidden h-10 w-10 shrink-0 items-center justify-center rounded-md sm:flex ${ring}`}>{icon}</div>
      </CardContent>
    </Card>
  );
}
