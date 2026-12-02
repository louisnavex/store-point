import Link from 'next/link';
import { redirect } from 'next/navigation';
import {
  AlertTriangle,
  ArrowLeftRight,
  Banknote,
  Boxes,
  History,
  Landmark,
  PiggyBank,
  Receipt,
  Scale,
  TrendingDown,
  TrendingUp,
  Wallet,
} from 'lucide-react';
import { requireActiveStore, can } from '@/lib/auth/guards';
import { Permission } from '@/lib/rbac';
import { financeRepo } from '@/lib/db/repositories/finance.repo';
import { productsRepo } from '@/lib/db/repositories/products.repo';
import { storesRepo } from '@/lib/db/repositories/stores.repo';
import { PageHeader } from '@/components/ui/page-header';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { formatMoney, getCurrencySymbol } from '@/lib/utils';
import {
  FINANCE_ACCOUNT_KIND_LABEL,
  FINANCE_TRANSACTION_TYPE_LABEL,
  PAYMENT_METHOD_LABEL,
  financeCategoryLabel,
} from '@/lib/finance-meta';
import type { FinanceTransactionType, PaymentMethod } from '@/lib/types';
import { FinanceChart } from './finance-chart';
import { AddAccountDialog } from './add-account-dialog';
import { RecordExpenseDialog } from './record-expense-dialog';
import { RecordMoneyInDialog } from './record-money-in-dialog';
import { TransferDialog } from './transfer-dialog';
import { PaymentRouting } from './payment-routing';
import { BackfillButton } from './backfill-button';
import { ExportLedgerButton } from './export-ledger-button';
import { SwitchStoreButton } from '../stores/switch-store-button';

function typeVariant(type: FinanceTransactionType) {
  if (type === 'sale' || type === 'capital' || type === 'opening') return 'success' as const;
  if (type === 'refund' || type === 'sale_purge' || type === 'owner_draw') return 'destructive' as const;
  if (type === 'expense') return 'warning' as const;
  if (type === 'adjustment' || type === 'reconciliation') return 'secondary' as const;
  return 'muted' as const;
}

export default async function FinancePage() {
  const { storeId, roles } = await requireActiveStore();
  if (!can(roles, Permission.FinanceRead)) redirect('/dashboard');

  // Provision default cash/bank/mobile accounts and payment routing for stores
  // created before the finance module existed. Idempotent and cheap.
  financeRepo.ensureDefaults(storeId);

  const store = storesRepo.byId(storeId)!;
  const sym = getCurrencySymbol(store.brandJson);
  const summary = financeRepo.summary(storeId);
  const mappings = financeRepo.mappings(storeId);
  const mappingByMethod = Object.fromEntries(mappings.map((mapping) => [mapping.method, mapping.accountId]));
  const transactions = financeRepo.recentTransactions(storeId, 14);
  const series = financeRepo.dailySeries(storeId, 30);

  const monthStart = new Date();
  const fromISO = new Date(monthStart.getFullYear(), monthStart.getMonth(), 1).toISOString();
  const toISO = new Date(monthStart.getFullYear(), monthStart.getMonth() + 1, 1).toISOString();
  const expenseBuckets = financeRepo.expenseBreakdown(storeId, fromISO, toISO);

  const canManageAccounts = can(roles, Permission.FinanceAccountsManage);
  const canWrite = can(roles, Permission.FinanceTransactionWrite);
  const canTransfer = can(roles, Permission.FinanceTransfer);
  const canAdjust = can(roles, Permission.FinanceAdjust);
  const canRestock = can(roles, Permission.StockAdjust);
  const archivedAccounts = canManageAccounts
    ? financeRepo.listAccounts(storeId, true).filter((account) => account.status === 'archived')
    : [];
  const canPlatform = can(roles, Permission.FinancePlatformRead);
  const platform = canPlatform ? financeRepo.platformSummary() : null;
  const hasUnposted = financeRepo.hasUnpostedSales(storeId);

  const products = productsRepo
    .list(storeId)
    .filter((product) => product.active === 1 && product.trackStock === 1)
    .map((product) => ({
      id: product.id,
      name: product.name,
      sku: product.sku,
      costCents: product.costCents,
      stockQty: product.stockQty,
      trackStock: product.trackStock,
    }));

  const monthNet = summary.monthInflowCents - summary.monthOutflowCents;

  return (
    <div className="space-y-6">
      <div className="rounded-2xl border border-primary/15 bg-gradient-to-br from-primary/[0.09] via-card to-emerald-500/[0.05] p-5 shadow-sm sm:p-7">
        <PageHeader
          title="Finance & accounts"
          description="See where every unit of money sits, log what leaves the till or bank, and track the store's financial growth against its stock."
          className="mb-0 sm:mb-0 md:mb-0"
          actions={
            <>
              <ExportLedgerButton />
              {canManageAccounts && <AddAccountDialog storeId={storeId} canSetOpening={canAdjust} />}
              {canWrite && (
                <>
                  <RecordMoneyInDialog
                    storeId={storeId}
                    accounts={summary.accounts}
                    currency={store.currency}
                    currencySymbol={sym}
                  />
                  <RecordExpenseDialog
                    storeId={storeId}
                    accounts={summary.accounts}
                    products={products}
                    currency={store.currency}
                    currencySymbol={sym}
                    canRestock={canRestock}
                  />
                </>
              )}
              {canTransfer && summary.accounts.length > 1 && (
                <TransferDialog
                  storeId={storeId}
                  accounts={summary.accounts}
                  currency={store.currency}
                  currencySymbol={sym}
                />
              )}
            </>
          }
        />
      </div>

      {hasUnposted && canAdjust && (
        <Card className="mb-6 border-sky-300/60 bg-sky-50/70 dark:bg-sky-950/20">
          <CardContent className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-start gap-3">
              <History className="mt-0.5 h-5 w-5 shrink-0 text-sky-700" />
              <div>
                <p className="text-sm font-semibold text-sky-900 dark:text-sky-200">
                  Historical sales are not in the ledger yet
                </p>
                <p className="text-xs text-sky-800/80 dark:text-sky-200/70">
                  Post them once to make account balances reflect the store&apos;s lifetime money flow. Safe to re-run — already-posted sales are skipped.
                </p>
              </div>
            </div>
            <BackfillButton storeId={storeId} />
          </CardContent>
        </Card>
      )}

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 sm:gap-4 xl:grid-cols-4">
        <Stat
          title="Cash across accounts"
          value={formatMoney(summary.cashCents, store.currency, sym)}
          subtitle={`${summary.accounts.length} active account${summary.accounts.length === 1 ? '' : 's'}`}
          tone={summary.cashCents < 0 ? 'destructive' : 'primary'}
          icon={<Wallet className="h-5 w-5" />}
        />
        <Stat
          title="Inventory at cost"
          value={formatMoney(summary.inventoryCostCents, store.currency, sym)}
          subtitle={`Retail value ${formatMoney(summary.inventoryRetailCents, store.currency, sym)}`}
          icon={<Boxes className="h-5 w-5" />}
        />
        <Stat
          title="Net finance"
          value={formatMoney(summary.netFinanceCents, store.currency, sym)}
          subtitle={
            summary.payablesCents > 0
              ? `cash + stock − ${formatMoney(summary.payablesCents, store.currency, sym)} payables`
              : 'cash + stock at cost'
          }
          tone="success"
          icon={<PiggyBank className="h-5 w-5" />}
        />
        <Stat
          title="Expenses this month"
          value={formatMoney(summary.monthExpenseCents, store.currency, sym)}
          subtitle={`Net movement ${monthNet >= 0 ? '+' : ''}${formatMoney(monthNet, store.currency, sym)}`}
          tone={summary.monthExpenseCents > 0 ? 'warning' : 'default'}
          icon={<TrendingDown className="h-5 w-5" />}
        />
      </div>

      {platform && (
        <Card className="overflow-hidden border-primary/25 bg-gradient-to-br from-primary/[0.06] via-card to-card shadow-sm">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Landmark className="h-4 w-4" /> Platform consolidated finance
            </CardTitle>
            <CardDescription>
              Root-only roll-up across every store: cash on hand, inventory at cost, and supplier payables.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {platform.currencies.length > 1 && (
              <p className="rounded-md border border-amber-300/60 bg-amber-50/70 px-3 py-2 text-xs text-amber-900 dark:bg-amber-950/20 dark:text-amber-200">
                Stores use {platform.currencies.join(', ')}. The aggregate totals are displayed in{' '}
                {store.currency} and assume 1:1 without conversion — use the per-store rows for exact
                amounts.
              </p>
            )}
            <div className="grid gap-3 sm:grid-cols-4">
              <MiniStat label="Platform cash" value={formatMoney(platform.cashCents, store.currency, sym)} />
              <MiniStat label="Platform stock" value={formatMoney(platform.inventoryCostCents, store.currency, sym)} />
              <MiniStat label="Supplier payables" value={formatMoney(platform.payablesCents, store.currency, sym)} />
              <MiniStat label="Net platform finance" value={formatMoney(platform.netFinanceCents, store.currency, sym)} />
            </div>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Store</TableHead>
                  <TableHead className="text-right">Cash</TableHead>
                  <TableHead className="text-right">Stock at cost</TableHead>
                  <TableHead className="text-right">Payables</TableHead>
                  <TableHead className="text-right">Net finance</TableHead>
                  <TableHead className="text-right">Month expenses</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {platform.rows.map((row) => (
                  <TableRow key={row.storeId}>
                    <TableCell className="font-medium">
                      {row.storeId === storeId ? (
                        row.storeName
                      ) : (
                        <SwitchStoreButton
                          storeId={row.storeId}
                          redirectTo="/finance"
                          label={row.storeName}
                          inlineLink
                        />
                      )}
                    </TableCell>
                    <TableCell className="text-right">{formatMoney(row.cashCents, row.currency)}</TableCell>
                    <TableCell className="text-right">{formatMoney(row.inventoryCostCents, row.currency)}</TableCell>
                    <TableCell className="text-right text-muted-foreground">{formatMoney(row.payablesCents, row.currency)}</TableCell>
                    <TableCell className="text-right font-semibold">{formatMoney(row.netFinanceCents, row.currency)}</TableCell>
                    <TableCell className="text-right text-muted-foreground">{formatMoney(row.monthExpenseCents, row.currency)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}

      <div className="grid gap-6 lg:grid-cols-2">
        <Card className="overflow-hidden border-primary/10 shadow-sm lg:col-span-2">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <TrendingUp className="h-4 w-4" /> Financial growth · last 30 days
            </CardTitle>
            <CardDescription>
              Total cash balance and daily net movement. Transfers between accounts do not change the total.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <FinanceChart series={series} currency={store.currency} currencySymbol={sym} />
            <div className="mt-3 grid gap-2 text-sm sm:grid-cols-3">
              <div className="rounded-md border bg-muted/20 px-3 py-2">
                Money in this month: <strong>{formatMoney(summary.monthInflowCents, store.currency, sym)}</strong>
              </div>
              <div className="rounded-md border bg-muted/20 px-3 py-2">
                Money out this month: <strong>{formatMoney(summary.monthOutflowCents, store.currency, sym)}</strong>
              </div>
              <div className="rounded-md border bg-muted/20 px-3 py-2">
                Net: <strong className={monthNet >= 0 ? 'text-success' : 'text-destructive'}>{formatMoney(monthNet, store.currency, sym)}</strong>
              </div>
            </div>
          </CardContent>
        </Card>
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-3 lg:col-span-2">
          <div className="flex items-end justify-between gap-2">
            <div>
              <h2 className="text-lg font-semibold tracking-tight">Money accounts</h2>
              <p className="text-sm text-muted-foreground">Balances are derived from the immutable ledger.</p>
            </div>
          </div>
          {summary.accounts.length === 0 ? (
            <Card>
              <CardContent className="p-6">
                <EmptyState
                  icon={<Wallet className="h-6 w-6" />}
                  title="No money accounts yet"
                  description="Create a cash drawer or bank account to start tracking money flow."
                />
              </CardContent>
            </Card>
          ) : (
            <div className="grid gap-3 sm:grid-cols-2">
              {summary.accounts.map((account) => {
                const methods = mappings
                  .filter((mapping) => mapping.accountId === account.id)
                  .map((mapping) => PAYMENT_METHOD_LABEL[mapping.method as PaymentMethod] ?? mapping.method);
                return (
                  <Card key={account.id} className="group overflow-hidden border-border/70 shadow-sm transition-all hover:-translate-y-0.5 hover:border-primary/30 hover:shadow-md">
                    <CardContent className="bg-gradient-to-br from-card via-card to-primary/[0.035] p-4 sm:p-5">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="truncate font-semibold">{account.name}</div>
                          <div className="mt-0.5 truncate text-xs text-muted-foreground">
                            {FINANCE_ACCOUNT_KIND_LABEL[account.kind]}
                            {account.provider ? ` · ${account.provider}` : ''}
                          </div>
                        </div>
                        <Badge variant={account.balanceCents < 0 ? 'destructive' : 'secondary'}>
                          {account.balanceCents < 0 ? 'negative' : 'active'}
                        </Badge>
                      </div>
                      <div className={`mt-4 text-2xl font-semibold tabular-nums tracking-tight sm:text-3xl ${account.balanceCents < 0 ? 'text-destructive' : ''}`}>
                        {formatMoney(account.balanceCents, store.currency, sym)}
                      </div>
                      <div className="mt-2 flex flex-wrap gap-1">
                        {methods.length === 0 ? (
                          <span className="text-xs text-muted-foreground">No payment routing</span>
                        ) : (
                          methods.map((method) => <Badge key={method} variant="outline">{method}</Badge>)
                        )}
                        {account.accountRef && <Badge variant="muted">{account.accountRef}</Badge>}
                      </div>
                      <div className="mt-3">
                        <Button asChild size="sm" variant="outline">
                          <Link href={`/finance/accounts/${account.id}`}>Statement</Link>
                        </Button>
                      </div>
                    </CardContent>
                  </Card>
                );
              })}
            </div>
          )}
          {archivedAccounts.length > 0 && (
            <Card className="mt-4 border-dashed border-border/80 bg-muted/20 shadow-none">
              <CardHeader className="pb-3">
                <CardTitle className="text-base">Archived accounts</CardTitle>
                <CardDescription>Read-only history remains available for every archived account.</CardDescription>
              </CardHeader>
              <CardContent>
                <ul className="grid gap-2 sm:grid-cols-2">
                  {archivedAccounts.map((account) => (
                    <li key={account.id}>
                      <Link
                        href={`/finance/accounts/${account.id}`}
                        className="flex items-center justify-between gap-3 rounded-lg border bg-card px-3 py-2.5 transition-colors hover:border-primary/30 hover:bg-accent/20"
                      >
                        <span className="min-w-0">
                          <span className="block truncate text-sm font-medium">{account.name}</span>
                          <span className="block text-xs text-muted-foreground">
                            {FINANCE_ACCOUNT_KIND_LABEL[account.kind]}
                          </span>
                        </span>
                        <span className="shrink-0 text-right">
                          <Badge variant="muted">Archived</Badge>
                          <span className="mt-1 block text-xs tabular-nums text-muted-foreground">
                            {formatMoney(account.balanceCents, store.currency, sym)}
                          </span>
                        </span>
                      </Link>
                    </li>
                  ))}
                </ul>
              </CardContent>
            </Card>
          )}
        </div>

        <div className="space-y-6">
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="flex items-center gap-2 text-base">
                <Scale className="h-4 w-4" /> Payment routing
              </CardTitle>
              <CardDescription>Which account receives each checkout method.</CardDescription>
            </CardHeader>
            <CardContent className="p-0">
              <PaymentRouting
                storeId={storeId}
                mapping={mappingByMethod}
                accounts={summary.accounts}
                canManage={canManageAccounts}
              />
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="flex items-center gap-2 text-base">
                <Receipt className="h-4 w-4" /> This month&apos;s expenses
              </CardTitle>
              <CardDescription>Where the money went.</CardDescription>
            </CardHeader>
            <CardContent>
              {expenseBuckets.length === 0 ? (
                <p className="text-sm text-muted-foreground">No expenses recorded this month.</p>
              ) : (
                <ul className="space-y-2">
                  {expenseBuckets.map((bucket) => {
                    const share =
                      summary.monthExpenseCents > 0
                        ? Math.round((bucket.cents / summary.monthExpenseCents) * 100)
                        : 0;
                    return (
                      <li key={bucket.category}>
                        <div className="flex items-center justify-between gap-2 text-sm">
                          <span className="capitalize">{financeCategoryLabel(bucket.category)}</span>
                          <span className="font-medium">{formatMoney(bucket.cents, store.currency, sym)}</span>
                        </div>
                        <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-muted">
                          <div className="h-full bg-amber-500" style={{ width: `${share}%` }} />
                        </div>
                        <div className="mt-0.5 text-[11px] text-muted-foreground">
                          {bucket.count} entr{bucket.count === 1 ? 'y' : 'ies'} · {share}%
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </CardContent>
          </Card>
        </div>
      </div>

      <Card className="overflow-hidden border-border/70 shadow-sm">
        <CardHeader className="pb-3">
          <CardTitle className="flex items-center gap-2">
            <Banknote className="h-4 w-4" /> Latest ledger activity
          </CardTitle>
          <CardDescription>Latest 14 postings across every account. Export the full ledger for a date range.</CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          {transactions.length === 0 ? (
            <div className="p-6">
              <EmptyState
                icon={<ArrowLeftRight className="h-6 w-6" />}
                title="Nothing posted yet"
                description="Sales post automatically. Use Record money out for purchases, rent, wages, and withdrawals."
              />
            </div>
          ) : (
            <Table className="min-w-[680px]">
              <TableHeader>
                <TableRow>
                  <TableHead>Date</TableHead>
                  <TableHead>Type</TableHead>
                  <TableHead>Description</TableHead>
                  <TableHead>Account</TableHead>
                  <TableHead className="text-right">Amount</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {transactions.map((transaction) => {
                  const net = transaction.entries.reduce((total, entry) => total + entry.amountCents, 0);
                  const accountNames = transaction.entries.map((entry) => entry.accountName).join(' → ');
                  return (
                    <TableRow key={transaction.id}>
                      <TableCell className="whitespace-nowrap text-xs text-muted-foreground">
                        {new Date(transaction.occurredAt).toLocaleString()}
                      </TableCell>
                      <TableCell>
                        <Badge variant={typeVariant(transaction.type)}>
                          {FINANCE_TRANSACTION_TYPE_LABEL[transaction.type]}
                        </Badge>
                      </TableCell>
                      <TableCell className="max-w-[22rem]">
                        <div className="truncate font-medium">{transaction.description}</div>
                        <div className="truncate text-xs text-muted-foreground">
                          {financeCategoryLabel(transaction.category)}
                        </div>
                      </TableCell>
                      <TableCell className="max-w-[14rem] truncate text-xs text-muted-foreground">
                        {accountNames}
                      </TableCell>
                      <TableCell className={`text-right font-semibold ${net < 0 ? 'text-destructive' : net > 0 ? 'text-success' : ''}`}>
                        {transaction.type === 'transfer'
                          ? formatMoney(transaction.amountCents, store.currency, sym)
                          : `${net > 0 ? '+' : net < 0 ? '−' : ''}${formatMoney(Math.abs(net), store.currency, sym)}`}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      {hasUnposted && !canAdjust && (
        <p className="flex items-center gap-2 text-xs text-muted-foreground">
          <AlertTriangle className="h-3.5 w-3.5" /> Some historical sales are not in the ledger. Ask a platform administrator to post them.
        </p>
      )}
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
    <Card className="overflow-hidden border-border/70 shadow-sm transition-shadow hover:shadow-md">
      <CardContent className="flex min-h-28 items-start justify-between gap-2 bg-gradient-to-br from-card to-primary/[0.025] p-4 sm:p-5">
        <div className="min-w-0">
          <div className="truncate text-[11px] uppercase tracking-wide text-muted-foreground sm:text-xs">{title}</div>
          <div className="mt-2 break-words text-xl font-semibold tabular-nums tracking-tight sm:text-2xl">{value}</div>
          <div className="mt-1 text-[11px] text-muted-foreground sm:text-xs">{subtitle}</div>
        </div>
        <div className={`hidden h-11 w-11 shrink-0 items-center justify-center rounded-xl sm:flex ${ring}`}>{icon}</div>
      </CardContent>
    </Card>
  );
}

function MiniStat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-md border bg-muted/20 px-3 py-2">
      <div className="text-[11px] uppercase tracking-wide text-muted-foreground">{label}</div>
      <div className="mt-1 text-lg font-semibold">{value}</div>
    </div>
  );
}
