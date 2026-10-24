import Link from 'next/link';
import { redirect } from 'next/navigation';
import { requireActiveStore, can } from '@/lib/auth/guards';
import { Permission } from '@/lib/rbac';
import { procurementRepo } from '@/lib/db/repositories/procurement.repo';
import { storesRepo } from '@/lib/db/repositories/stores.repo';
import { PageHeader } from '@/components/ui/page-header';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { formatDate, formatMoney, getCurrencySymbol } from '@/lib/utils';
import { Truck, PackagePlus } from 'lucide-react';
import { AddSupplierDialog, ArchiveSupplierButton, EditSupplierDialog } from './supplier-dialog';

export default async function SuppliersPage() {
  const { storeId, roles } = await requireActiveStore();
  if (!can(roles, Permission.ProcurementRead)) redirect('/dashboard');

  const store = storesRepo.byId(storeId)!;
  const sym = getCurrencySymbol(store.brandJson);
  const suppliers = procurementRepo.listSuppliers(storeId, true);
  const canManage = can(roles, Permission.ProcurementManage);
  const canOrder = can(roles, Permission.ProcurementManage);

  return (
    <div>
      <PageHeader
        title="Suppliers"
        description="Who you buy stock from. Suppliers connect purchase orders, receiving, and outstanding payables."
        actions={
          <>
            <Button asChild variant="outline">
              <Link href="/purchases">
                <PackagePlus className="h-4 w-4" /> Purchase orders
              </Link>
            </Button>
            {canManage && <AddSupplierDialog storeId={storeId} />}
          </>
        }
      />

      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base">
            {suppliers.length} supplier{suppliers.length === 1 ? '' : 's'}
          </CardTitle>
          <CardDescription>
            Lifetime received value and unpaid balances are derived from purchase orders.
          </CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          {suppliers.length === 0 ? (
            <div className="p-6">
              <EmptyState
                icon={<Truck className="h-6 w-6" />}
                title="No suppliers yet"
                description={
                  canManage
                    ? 'Add your first supplier, then raise a purchase order to restock.'
                    : 'Suppliers added by a manager will appear here.'
                }
                action={canManage ? <AddSupplierDialog storeId={storeId} /> : undefined}
              />
            </div>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Supplier</TableHead>
                  <TableHead className="hidden sm:table-cell">Contact</TableHead>
                  <TableHead className="text-right">Orders</TableHead>
                  <TableHead className="hidden text-right md:table-cell">Received</TableHead>
                  <TableHead className="text-right">Outstanding</TableHead>
                  <TableHead className="hidden text-right lg:table-cell">Last order</TableHead>
                  {canOrder && <TableHead className="w-40 text-right">Actions</TableHead>}
                </TableRow>
              </TableHeader>
              <TableBody>
                {suppliers.map((supplier) => (
                  <TableRow key={supplier.id}>
                    <TableCell>
                      <div className="font-medium">{supplier.name}</div>
                      <div className="text-xs text-muted-foreground">
                        {supplier.status === 'archived' && <Badge variant="muted">Archived</Badge>}
                        {supplier.status === 'active' && supplier.openOrderCount > 0 && (
                          <Badge variant="warning">{supplier.openOrderCount} open</Badge>
                        )}
                      </div>
                    </TableCell>
                    <TableCell className="hidden text-muted-foreground sm:table-cell">
                      {[supplier.contactName, supplier.phone, supplier.email].filter(Boolean).join(' · ') || '—'}
                    </TableCell>
                    <TableCell className="text-right">{supplier.orderCount}</TableCell>
                    <TableCell className="hidden text-right md:table-cell">
                      {formatMoney(supplier.totalReceivedCents, store.currency, sym)}
                    </TableCell>
                    <TableCell className="text-right font-semibold">
                      {supplier.outstandingCents > 0 ? (
                        <span className="text-amber-600 dark:text-amber-400">
                          {formatMoney(supplier.outstandingCents, store.currency, sym)}
                        </span>
                      ) : (
                        <span className="text-muted-foreground">—</span>
                      )}
                    </TableCell>
                    <TableCell className="hidden text-right text-muted-foreground lg:table-cell">
                      {supplier.lastOrderAt ? formatDate(supplier.lastOrderAt) : '—'}
                    </TableCell>
                    {canOrder && (
                      <TableCell className="text-right">
                        {supplier.status === 'active' ? (
                          <div className="flex justify-end gap-1">
                            <EditSupplierDialog storeId={storeId} supplier={supplier} />
                            <ArchiveSupplierButton storeId={storeId} supplier={supplier} />
                          </div>
                        ) : (
                          <span className="text-xs text-muted-foreground">Archived</span>
                        )}
                      </TableCell>
                    )}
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
