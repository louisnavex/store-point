import Link from 'next/link';
import { redirect } from 'next/navigation';
import { requireActiveStore, can } from '@/lib/auth/guards';
import { Permission } from '@/lib/rbac';
import { procurementRepo } from '@/lib/db/repositories/procurement.repo';
import { productsRepo } from '@/lib/db/repositories/products.repo';
import { storesRepo } from '@/lib/db/repositories/stores.repo';
import { PageHeader } from '@/components/ui/page-header';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { formatDate, formatMoney, getCurrencySymbol } from '@/lib/utils';
import {
  Banknote,
  ClipboardList,
  PackageCheck,
  TriangleAlert,
  Truck,
} from 'lucide-react';
import type { PurchaseOrderStatus } from '@/lib/types';
import { CreateOrderDialog } from './create-order-dialog';

function statusVariant(status: PurchaseOrderStatus) {
  if (status === 'received') return 'success' as const;
  if (status === 'partial') return 'warning' as const;
  if (status === 'cancelled') return 'destructive' as const;
  if (status === 'ordered') return 'secondary' as const;
  return 'muted' as const;
}

const STATUS_LABEL: Record<PurchaseOrderStatus, string> = {
  draft: 'Draft',
  ordered: 'Ordered',
  partial: 'Partially received',
  received: 'Received',
  cancelled: 'Cancelled',
};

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

      <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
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

      {suggestions.length > 0 && (
        <Card className="mt-6 border-amber-300/60 bg-amber-50/50 dark:bg-amber-950/10">
          <CardHeader className="pb-3">
            <CardTitle className="flex items-center gap-2 text-base">
              <TriangleAlert className="h-4 w-4 text-amber-600" /> Low stock reorder suggestions
            </CardTitle>
            <CardDescription>
              {suggestions.length} product{suggestions.length === 1 ? '' : 's'} at or below the low-stock threshold.
              {canManage ? ' Use “Add low-stock items” when creating a purchase order.' : ''}
            </CardDescription>
          </CardHeader>
          <CardContent className="p-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Product</TableHead>
                  <TableHead className="text-right">In stock</TableHead>
                  <TableHead className="text-right">Threshold</TableHead>
                  <TableHead className="text-right">Suggested qty</TableHead>
                  <TableHead className="text-right">Est. cost</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {suggestions.slice(0, 8).map((suggestion) => (
                  <TableRow key={suggestion.productId}>
                    <TableCell>
                      <div className="font-medium">{suggestion.name}</div>
                      <div className="text-xs text-muted-foreground">{suggestion.sku}</div>
                    </TableCell>
                    <TableCell className="text-right">{suggestion.stockQty}</TableCell>
                    <TableCell className="text-right text-muted-foreground">{suggestion.lowStockThreshold}</TableCell>
                    <TableCell className="text-right font-semibold">{suggestion.suggestedQty}</TableCell>
                    <TableCell className="text-right">{formatMoney(suggestion.estimatedCostCents, store.currency, sym)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}

      <Card className="mt-6">
        <CardHeader className="pb-3">
          <CardTitle className="text-base">Purchase orders</CardTitle>
          <CardDescription>Stock only moves when a receipt is recorded.</CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          {orders.length === 0 ? (
            <div className="p-6">
              <EmptyState
                icon={<ClipboardList className="h-6 w-6" />}
                title="No purchase orders yet"
                description={
                  canManage
                    ? 'Create a purchase order to restock, then receive it when the delivery arrives.'
                    : 'Purchase orders raised by a manager will appear here.'
                }
              />
            </div>
          ) : (
            <Table className="min-w-[760px]">
              <TableHeader>
                <TableRow>
                  <TableHead>Order</TableHead>
                  <TableHead>Supplier</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="hidden md:table-cell">Expected</TableHead>
                  <TableHead className="text-right">Total</TableHead>
                  <TableHead className="text-right">Received</TableHead>
                  <TableHead className="text-right">Payment</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {orders.map((order) => (
                  <TableRow key={order.id}>
                    <TableCell>
                      <Link className="font-medium hover:underline" href={`/purchases/${order.id}`}>
                        {order.number}
                      </Link>
                      <div className="text-xs text-muted-foreground">
                        {order.lineCount} line{order.lineCount === 1 ? '' : 's'}
                        {order.orderedAt ? ` · ${formatDate(order.orderedAt)}` : ' · not placed'}
                      </div>
                    </TableCell>
                    <TableCell>{order.supplierName}</TableCell>
                    <TableCell>
                      <Badge variant={statusVariant(order.status)}>{STATUS_LABEL[order.status]}</Badge>
                    </TableCell>
                    <TableCell className="hidden text-muted-foreground md:table-cell">
                      {order.expectedAt ? formatDate(order.expectedAt) : '—'}
                    </TableCell>
                    <TableCell className="text-right">{formatMoney(order.totalCents, order.currency, sym)}</TableCell>
                    <TableCell className="text-right text-muted-foreground">
                      {formatMoney(order.receivedCents, order.currency, sym)}
                    </TableCell>
                    <TableCell className="text-right">
                      {order.paymentStatus === 'paid' ? (
                        <Badge variant="success">Paid</Badge>
                      ) : order.receivedCents > 0 ? (
                        <Badge variant="warning">Payable</Badge>
                      ) : (
                        <span className="text-xs text-muted-foreground">—</span>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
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
    warning: 'bg-amber-100 text-amber-700',
    destructive: 'bg-destructive/15 text-destructive',
  }[tone];
  return (
    <Card>
      <CardContent className="flex items-start justify-between gap-2 p-4 sm:p-5">
        <div className="min-w-0">
          <div className="truncate text-[11px] uppercase tracking-wide text-muted-foreground sm:text-xs">{title}</div>
          <div className="mt-1 break-words text-xl font-semibold tracking-tight sm:text-2xl">{value}</div>
          <div className="mt-1 text-[11px] text-muted-foreground sm:text-xs">{subtitle}</div>
        </div>
        <div className={`hidden h-10 w-10 shrink-0 items-center justify-center rounded-md sm:flex ${ring}`}>{icon}</div>
      </CardContent>
    </Card>
  );
}
