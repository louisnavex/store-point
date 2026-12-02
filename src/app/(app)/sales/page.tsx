import Link from 'next/link';
import { redirect } from 'next/navigation';
import { requireActiveStore, can } from '@/lib/auth/guards';
import { Permission } from '@/lib/rbac';
import { salesRepo } from '@/lib/db/repositories/sales.repo';
import { storesRepo } from '@/lib/db/repositories/stores.repo';
import { customersRepo } from '@/lib/db/repositories/customers.repo';
import { usersRepo } from '@/lib/db/repositories/users.repo';
import { PageHeader } from '@/components/ui/page-header';
import { Card, CardContent } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Badge } from '@/components/ui/badge';
import { ShieldAlert } from 'lucide-react';
import { formatMoney, getCurrencySymbol } from '@/lib/utils';
import { TrackingPanel } from './tracking-panel';
import { ExportSalesButton } from './export-button';
import { SalesListClient, type SaleRowView } from './sales-list-client';

export default async function SalesListPage() {
  const { storeId, roles } = await requireActiveStore();
  if (!can(roles, Permission.SalesRead)) redirect('/dashboard');
  const store = storesRepo.byId(storeId)!;
  const sym = getCurrencySymbol(store.brandJson);
  const sales = salesRepo.list(storeId, 150);

  const now = new Date();
  const trackingDay = salesRepo.tracking(storeId, 'day', now, 14);
  const trackingWeek = salesRepo.tracking(storeId, 'week', now, 12);
  const trackingMonth = salesRepo.tracking(storeId, 'month', now, 12);

  const canSeePurged = can(roles, Permission.SalesPurgedRead);
  const purged = canSeePurged ? salesRepo.purgedList(storeId, 50) : [];

  const customers = customersRepo.list(storeId);
  const customerNameById = new Map(customers.map((c) => [c.id, c.name]));
  const users = usersRepo.list();
  const userNameById = new Map(users.map((u) => [u.id, u.name]));

  const rows: SaleRowView[] = sales.map((s) => ({
    id: s.id,
    receiptNumber: s.receiptNumber,
    createdAt: s.createdAt,
    itemCount: salesRepo.items(s.id).length,
    customerName: s.customerId ? customerNameById.get(s.customerId) ?? null : null,
    cashierName: userNameById.get(s.cashierId) ?? null,
    paymentMethod: s.paymentMethod,
    totalCents: s.totalCents,
    status: s.status,
  }));

  return (
    <div>
      <PageHeader
        title="Sales history"
        description="Search receipts, filter by status or payment method, and process refunds."
        actions={<ExportSalesButton />}
      />

      <TrackingPanel
        day={trackingDay}
        week={trackingWeek}
        month={trackingMonth}
        currency={store.currency}
        currencySymbol={sym}
      />

      <SalesListClient sales={rows} currency={store.currency} currencySymbol={sym} />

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
                    <TableCell className="whitespace-nowrap text-xs tabular-nums text-muted-foreground">
                      {s.purgedAt ? new Date(s.purgedAt).toLocaleString() : '—'}
                    </TableCell>
                    <TableCell className="hidden text-xs sm:table-cell">
                      {userNameById.get(s.purgedBy ?? '') ?? 'platform administrator'}
                    </TableCell>
                    <TableCell className="hidden max-w-[22rem] truncate text-xs text-muted-foreground sm:table-cell">
                      {s.purgeReason || '—'}
                    </TableCell>
                    <TableCell className="text-right font-semibold tabular-nums">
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
