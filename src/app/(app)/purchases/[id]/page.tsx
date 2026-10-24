import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { requireActiveStore, can } from '@/lib/auth/guards';
import { Permission } from '@/lib/rbac';
import { procurementRepo } from '@/lib/db/repositories/procurement.repo';
import { financeRepo } from '@/lib/db/repositories/finance.repo';
import { storesRepo } from '@/lib/db/repositories/stores.repo';
import { PageHeader } from '@/components/ui/page-header';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { formatDate, formatMoney, getCurrencySymbol } from '@/lib/utils';
import { ClipboardList, PackageCheck, Receipt, Truck } from 'lucide-react';
import type { PurchaseOrderStatus } from '@/lib/types';
import { CancelOrderButton, PlaceOrderButton } from '../order-actions';
import { ReceiveOrderDialog } from '../receive-dialog';
import { PayOrderDialog } from '../pay-dialog';

const STATUS_LABEL: Record<PurchaseOrderStatus, string> = {
  draft: 'Draft',
  ordered: 'Ordered',
  partial: 'Partially received',
  received: 'Received',
  cancelled: 'Cancelled',
};

function statusVariant(status: PurchaseOrderStatus) {
  if (status === 'received') return 'success' as const;
  if (status === 'partial') return 'warning' as const;
  if (status === 'cancelled') return 'destructive' as const;
  if (status === 'ordered') return 'secondary' as const;
  return 'muted' as const;
}

interface PageProps {
  params: Promise<{ id: string }>;
}

export default async function PurchaseOrderPage({ params }: PageProps) {
  const { id } = await params;
  const { storeId, roles } = await requireActiveStore();
  if (!can(roles, Permission.ProcurementRead)) redirect('/dashboard');

  const detail = procurementRepo.purchaseOrder(storeId, id);
  if (!detail) notFound();

  const store = storesRepo.byId(storeId)!;
  const sym = getCurrencySymbol(store.brandJson);
  const { order, supplier, lines, receipts } = detail;
  const canPay = can(roles, Permission.ProcurementPay) && can(roles, Permission.FinanceTransactionWrite);
  if (canPay) financeRepo.ensureDefaults(storeId);
  const accounts = financeRepo.listAccounts(storeId).map((account) => ({
    id: account.id,
    name: account.name,
    balanceCents: account.balanceCents,
  }));

  const canManage = can(roles, Permission.ProcurementManage);
  const canReceive = can(roles, Permission.ProcurementReceive) && can(roles, Permission.StockAdjust);
  const remainingLines = lines.filter((line) => line.qtyOrdered - line.qtyReceived > 0);
  const canReceiveNow = canReceive && remainingLines.length > 0 && ['ordered', 'partial'].includes(order.status);
  const payableCents = order.paymentStatus === 'unpaid' ? order.receivedCents : 0;

  return (
    <div>
      <PageHeader
        title={
          <span className="flex items-center gap-2">
            <ClipboardList className="h-6 w-6 text-primary" />
            {order.number}
          </span>
        }
        description={
          <span className="flex flex-wrap items-center gap-2">
            <Link className="hover:underline" href="/suppliers">
              {supplier.name}
            </Link>
            <Badge variant={statusVariant(order.status)}>{STATUS_LABEL[order.status]}</Badge>
            {order.paymentStatus === 'paid' ? (
              <Badge variant="success">Paid</Badge>
            ) : payableCents > 0 ? (
              <Badge variant="warning">Payable {formatMoney(payableCents, order.currency, sym)}</Badge>
            ) : null}
          </span>
        }
        actions={
          <>
            {canManage && order.status === 'draft' && <PlaceOrderButton storeId={storeId} orderId={order.id} />}
            {canReceiveNow && (
              <ReceiveOrderDialog
                storeId={storeId}
                orderId={order.id}
                orderNumber={order.number}
                lines={remainingLines.map((line) => ({
                  id: line.id,
                  productName: line.productName,
                  productSku: line.productSku,
                  qtyOrdered: line.qtyOrdered,
                  qtyReceived: line.qtyReceived,
                  unitCostCents: line.unitCostCents,
                }))}
                accounts={accounts}
                canPay={canPay}
                currency={order.currency}
                currencySymbol={sym}
              />
            )}
            {canPay && payableCents > 0 && order.status === 'received' && (
              <PayOrderDialog
                storeId={storeId}
                orderId={order.id}
                orderNumber={order.number}
                supplierName={supplier.name}
                amountCents={payableCents}
                accounts={accounts}
                currency={order.currency}
                currencySymbol={sym}
              />
            )}
            {canManage && ['draft', 'ordered'].includes(order.status) && order.receivedCents === 0 && (
              <CancelOrderButton storeId={storeId} orderId={order.id} />
            )}
            <Button asChild variant="ghost">
              <Link href="/purchases">Back</Link>
            </Button>
          </>
        }
      />

      <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
        <MiniStat label="Order total" value={formatMoney(order.totalCents, order.currency, sym)} />
        <MiniStat label="Received value" value={formatMoney(order.receivedCents, order.currency, sym)} />
        <MiniStat label="Outstanding" value={formatMoney(payableCents, order.currency, sym)} tone={payableCents > 0 ? 'warning' : 'default'} />
        <MiniStat
          label="Expected"
          value={order.expectedAt ? formatDate(order.expectedAt) : '—'}
        />
      </div>

      {order.notes && (
        <Card className="mt-6">
          <CardContent className="p-4 text-sm">
            <div className="text-xs uppercase tracking-wide text-muted-foreground">Notes</div>
            <p className="mt-1 whitespace-pre-wrap">{order.notes}</p>
          </CardContent>
        </Card>
      )}

      <Card className="mt-6">
        <CardHeader className="pb-3">
          <CardTitle className="flex items-center gap-2 text-base">
            <Truck className="h-4 w-4" /> Order lines
          </CardTitle>
          <CardDescription>Stock increases only as each line is received.</CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          <Table className="min-w-[640px]">
            <TableHeader>
              <TableRow>
                <TableHead>Product</TableHead>
                <TableHead className="text-right">Ordered</TableHead>
                <TableHead className="text-right">Received</TableHead>
                <TableHead className="text-right">Outstanding</TableHead>
                <TableHead className="text-right">Unit cost</TableHead>
                <TableHead className="text-right">Line total</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {lines.map((line) => (
                <TableRow key={line.id}>
                  <TableCell>
                    <div className="font-medium">{line.productName}</div>
                    <div className="text-xs text-muted-foreground">{line.productSku}</div>
                  </TableCell>
                  <TableCell className="text-right">{line.qtyOrdered}</TableCell>
                  <TableCell className="text-right">{line.qtyReceived}</TableCell>
                  <TableCell className="text-right font-semibold">{line.qtyOrdered - line.qtyReceived}</TableCell>
                  <TableCell className="text-right">{formatMoney(line.unitCostCents, order.currency, sym)}</TableCell>
                  <TableCell className="text-right">{formatMoney(line.lineTotalCents, order.currency, sym)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <Card className="mt-6">
        <CardHeader className="pb-3">
          <CardTitle className="flex items-center gap-2 text-base">
            <Receipt className="h-4 w-4" /> Receiving history
          </CardTitle>
          <CardDescription>Append-only receipts; each one posted an inventory movement.</CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          {receipts.length === 0 ? (
            <div className="flex items-center gap-2 p-6 text-sm text-muted-foreground">
              <PackageCheck className="h-4 w-4" /> Nothing received yet.
            </div>
          ) : (
            <Table className="min-w-[560px]">
              <TableHeader>
                <TableRow>
                  <TableHead>Received</TableHead>
                  <TableHead>By</TableHead>
                  <TableHead>Note</TableHead>
                  <TableHead className="text-right">Value</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {receipts.map((receipt) => (
                  <TableRow key={receipt.id}>
                    <TableCell className="whitespace-nowrap text-xs text-muted-foreground">
                      {formatDate(receipt.createdAt)}
                    </TableCell>
                    <TableCell>{receipt.receivedByName}</TableCell>
                    <TableCell className="max-w-[18rem] text-muted-foreground">
                      {receipt.note || (
                        <span className="text-xs">
                          {receipt.lines
                            .map((line) => `${line.productName} ×${line.qty}`)
                            .join(', ')}
                        </span>
                      )}
                    </TableCell>
                    <TableCell className="text-right">
                      {formatMoney(
                        receipt.lines.reduce((total, line) => total + line.qty * line.unitCostCents, 0),
                        order.currency,
                        sym,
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

function MiniStat({
  label,
  value,
  tone = 'default',
}: {
  label: string;
  value: string;
  tone?: 'default' | 'warning';
}) {
  return (
    <div className="rounded-md border bg-muted/20 px-3 py-2">
      <div className="text-[11px] uppercase tracking-wide text-muted-foreground">{label}</div>
      <div className={`mt-1 text-lg font-semibold ${tone === 'warning' ? 'text-amber-600 dark:text-amber-400' : ''}`}>
        {value}
      </div>
    </div>
  );
}
