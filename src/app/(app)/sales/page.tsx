import Link from 'next/link';
import { redirect } from 'next/navigation';
import { requireActiveStore, can } from '@/lib/auth/guards';
import { Permission } from '@/lib/rbac';
import { salesRepo } from '@/lib/db/repositories/sales.repo';
import { productsRepo } from '@/lib/db/repositories/products.repo';
import { storesRepo } from '@/lib/db/repositories/stores.repo';
import { customersRepo } from '@/lib/db/repositories/customers.repo';
import { usersRepo } from '@/lib/db/repositories/users.repo';
import { PageHeader } from '@/components/ui/page-header';
import { Card, CardContent } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Badge } from '@/components/ui/badge';
import { EmptyState } from '@/components/ui/empty-state';
import { Button } from '@/components/ui/button';
import { ShoppingCart, ShieldAlert } from 'lucide-react';
import { formatMoney, getCurrencySymbol } from '@/lib/utils';
import { TrackingPanel } from './tracking-panel';
import { ExportSalesButton } from './export-button';

export default async function SalesListPage() {
  const { storeId, roles } = await requireActiveStore();
  if (!can(roles, Permission.SalesRead)) redirect('/dashboard');
  const store = storesRepo.byId(storeId)!;
  const sym = getCurrencySymbol(store.brandJson);
  const sales = salesRepo.list(storeId, 100);

  // Daily / weekly / monthly tracking, computed for all three periods up-front
  // so the client panel can switch tabs without a round-trip.
  const now = new Date();
  const trackingDay = salesRepo.tracking(storeId, 'day', now, 14);
  const trackingWeek = salesRepo.tracking(storeId, 'week', now, 12);
  const trackingMonth = salesRepo.tracking(storeId, 'month', now, 12);

  // Purged records: invisible to everyday sales RBAC; surfaced separately to
  // higher-ups (MANAGER / ROOT_ADMIN) for oversight.
  const canSeePurged = can(roles, Permission.SalesPurgedRead);
  const purged = canSeePurged ? salesRepo.purgedList(storeId, 50) : [];

  // Pre-build lookup tables.
  const products = productsRepo.list(storeId);
  const customers = customersRepo.list(storeId);
  const users = usersRepo.list();

  return (
    <div>
      <PageHeader
        title="Sales history"
        description="Browse and refund transactions."
        actions={<ExportSalesButton />}
      />

      <TrackingPanel
        day={trackingDay}
        week={trackingWeek}
        month={trackingMonth}
        currency={store.currency}
        currencySymbol={sym}
      />

      <Card>
        <CardContent className="p-0">
          {sales.length === 0 ? (
            <div className="p-6">
              <EmptyState
                icon={<ShoppingCart className="h-6 w-6" />}
                title="No sales recorded yet"
                description="Transactions you record at the cash register will appear here."
              />
            </div>
          ) : (
            <Table className="min-w-[640px]">
              <TableHeader>
                <TableRow>
                  <TableHead>Receipt</TableHead>
                  <TableHead>Date</TableHead>
                  <TableHead>Items</TableHead>
                  <TableHead className="hidden sm:table-cell">Customer</TableHead>
                  <TableHead className="hidden sm:table-cell">Cashier</TableHead>
                  <TableHead>Method</TableHead>
                  <TableHead className="text-right">Total</TableHead>
                  <TableHead className="text-right">Status</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {sales.map((s) => {
                  const items = salesRepo.items(s.id);
                  const cust = s.customerId ? customers.find((c) => c.id === s.customerId) : null;
                  const cashier = users.find((u) => u.id === s.cashierId);
                  return (
                    <TableRow key={s.id} className="cursor-pointer">
                      <TableCell>
                        <Link className="font-medium hover:underline" href={`/sales/${s.id}`}>
                          {s.receiptNumber}
                        </Link>
                      </TableCell>
                      <TableCell className="whitespace-nowrap text-xs text-muted-foreground">
                        {new Date(s.createdAt).toLocaleString()}
                      </TableCell>
                      <TableCell>{items.length}</TableCell>
                      <TableCell className="hidden sm:table-cell">{cust?.name ?? <span className="text-muted-foreground">—</span>}</TableCell>
                      <TableCell className="hidden sm:table-cell">{cashier?.name ?? <span className="text-muted-foreground">—</span>}</TableCell>
                      <TableCell className="capitalize">{s.paymentMethod}</TableCell>
                      <TableCell className="text-right font-semibold">{formatMoney(s.totalCents, store.currency, sym)}</TableCell>
                      <TableCell className="text-right">
                        <Badge
                          variant={s.status === 'completed' ? 'secondary' : s.status === 'refunded' ? 'destructive' : 'warning'}
                        >
                          {s.status.replace('_', ' ')}
                        </Badge>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      {purged.length > 0 && (
        <Card className="mt-6 border-dashed">
          <CardContent className="p-0">
            <div className="flex flex-wrap items-center gap-2 border-b bg-muted/30 px-4 py-3 text-sm font-semibold text-muted-foreground">
              <ShieldAlert className="h-4 w-4" /> Purged records · {purged.length}
              <span className="ml-auto text-xs font-normal">
                Hidden from staff sales views · administrator oversight
              </span>
            </div>
            <Table className="min-w-[640px]">
              <TableHeader>
                <TableRow>
                  <TableHead>Receipt</TableHead>
                  <TableHead>Purged</TableHead>
                  <TableHead className="hidden sm:table-cell">By</TableHead>
                  <TableHead className="hidden sm:table-cell">Reason</TableHead>
                  <TableHead className="text-right">Total</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {purged.map((s) => (
                  <TableRow key={s.id}>
                    <TableCell>
                      <span className="flex flex-wrap items-center gap-2">
                        <Link className="font-medium hover:underline" href={`/sales/${s.id}`}>
                          {s.receiptNumber}
                        </Link>
                        <Badge variant="destructive">purged</Badge>
                      </span>
                    </TableCell>
                    <TableCell className="whitespace-nowrap text-xs text-muted-foreground">
                      {s.purgedAt ? new Date(s.purgedAt).toLocaleString() : '—'}
                    </TableCell>
                    <TableCell className="hidden text-xs sm:table-cell">
                      {users.find((u) => u.id === s.purgedBy)?.name ?? 'platform administrator'}
                    </TableCell>
                    <TableCell className="hidden max-w-[22rem] truncate text-xs text-muted-foreground sm:table-cell">
                      {s.purgeReason || '—'}
                    </TableCell>
                    <TableCell className="text-right font-semibold">
                      {formatMoney(s.totalCents, store.currency, sym)}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
