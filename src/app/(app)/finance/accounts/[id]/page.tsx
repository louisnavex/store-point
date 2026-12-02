import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ArrowLeft, Banknote, Scale, ShieldCheck, Undo2 } from 'lucide-react';
import { requireActiveStore, can } from '@/lib/auth/guards';
import { Permission } from '@/lib/rbac';
import { financeRepo } from '@/lib/db/repositories/finance.repo';
import { storesRepo } from '@/lib/db/repositories/stores.repo';
import { usersRepo } from '@/lib/db/repositories/users.repo';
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
import { ReconcileDialog } from '../../reconcile-dialog';
import { AccountSettingsDialog } from '../../account-settings-dialog';
import { ReverseTransactionDialog } from '../../reverse-transaction-dialog';
import { ExportLedgerButton } from '../../export-ledger-button';

interface PageProps {
  params: Promise<{ id: string }>;
}

const REVERSIBLE_TYPES = new Set<FinanceTransactionType>([
  'expense',
  'owner_draw',
  'transfer',
  'capital',
  'adjustment',
  'opening',
  'reconciliation',
]);

function statusVariant(status: string) {
  if (status === 'matched') return 'success' as const;
  if (status === 'discrepancy') return 'warning' as const;
  return 'secondary' as const;
}

export default async function FinanceAccountPage({ params }: PageProps) {
  const { id } = await params;
  const { storeId, roles } = await requireActiveStore();
  if (!can(roles, Permission.FinanceRead)) notFound();

  const store = storesRepo.byId(storeId)!;
  const sym = getCurrencySymbol(store.brandJson);
  const account = financeRepo.account(storeId, id);
  if (!account) notFound();

  const statement = financeRepo.accountStatement(storeId, account.id, 300);
  const totals = financeRepo.accountTotals(storeId, account.id);
  const reconciliations = financeRepo.reconciliations(storeId, account.id, 10);
  const mappings = financeRepo.mappings(storeId).filter((mapping) => mapping.accountId === account.id);
  const reversedIds = financeRepo.reversedTransactionIds(storeId);
  const users = new Map(usersRepo.list().map((user) => [user.id, user.name]));

  const canManage = can(roles, Permission.FinanceAccountsManage);
  const canReconcile = can(roles, Permission.FinanceReconcile) && account.status === 'active';
  const canAdjust = can(roles, Permission.FinanceAdjust);

  return (
    <div>
      <div className="mb-4">
        <Button asChild variant="ghost" size="sm">
          <Link href="/finance">
            <ArrowLeft className="h-4 w-4" /> Finance
          </Link>
        </Button>
      </div>

      <PageHeader
        title={
          <span className="flex flex-wrap items-center gap-2">
            <Banknote className="h-6 w-6 text-primary" /> {account.name}
            <Badge variant={account.status === 'active' ? 'success' : 'muted'}>{account.status}</Badge>
          </span>
        }
        description={
          <span>
            {FINANCE_ACCOUNT_KIND_LABEL[account.kind]}
            {account.provider ? ` · ${account.provider}` : ''}
            {account.accountRef ? ` · ${account.accountRef}` : ''}
          </span>
        }
        actions={
          <>
            <ExportLedgerButton accountId={account.id} accountName={account.name} />
            {canReconcile && (
              <ReconcileDialog
                storeId={storeId}
                accountId={account.id}
                accountName={account.name}
                expectedCents={account.balanceCents}
                currency={store.currency}
                currencySymbol={sym}
                canAdjust={canAdjust}
              />
            )}
            {canManage && (
              <AccountSettingsDialog
                storeId={storeId}
                account={account}
              />
            )}
          </>
        }
      />

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 sm:gap-4 xl:grid-cols-4">
        <Card className="overflow-hidden border-primary/20 bg-gradient-to-br from-primary/[0.08] via-card to-card shadow-sm">
          <CardContent className="p-4 sm:p-5">
            <div className="text-[11px] uppercase tracking-wide text-muted-foreground sm:text-xs">Current balance</div>
            <div className={`mt-2 text-2xl font-semibold tabular-nums tracking-tight sm:text-3xl ${account.balanceCents < 0 ? 'text-destructive' : ''}`}>
              {formatMoney(account.balanceCents, store.currency, sym)}
            </div>
            <div className="mt-1 text-xs text-muted-foreground">derived from {totals.entriesCount} ledger lines</div>
          </CardContent>
        </Card>
        <Card className="shadow-sm">
          <CardContent className="p-4 sm:p-5">
            <div className="text-[11px] uppercase tracking-wide text-muted-foreground sm:text-xs">Total in</div>
            <div className="mt-1 text-2xl font-semibold tabular-nums tracking-tight text-success">{formatMoney(totals.inCents, store.currency, sym)}</div>
            <div className="mt-1 text-xs text-muted-foreground">lifetime</div>
          </CardContent>
        </Card>
        <Card className="shadow-sm">
          <CardContent className="p-4 sm:p-5">
            <div className="text-[11px] uppercase tracking-wide text-muted-foreground sm:text-xs">Total out</div>
            <div className="mt-1 text-2xl font-semibold tabular-nums tracking-tight text-destructive">{formatMoney(totals.outCents, store.currency, sym)}</div>
            <div className="mt-1 text-xs text-muted-foreground">lifetime</div>
          </CardContent>
        </Card>
        <Card className="shadow-sm">
          <CardContent className="p-4 sm:p-5">
            <div className="text-[11px] uppercase tracking-wide text-muted-foreground sm:text-xs">Payment routing</div>
            <div className="mt-2 flex flex-wrap gap-1">
              {mappings.length === 0 ? (
                <span className="text-sm text-muted-foreground">None</span>
              ) : (
                mappings.map((mapping) => (
                  <Badge key={mapping.id} variant="outline">
                    {PAYMENT_METHOD_LABEL[mapping.method as PaymentMethod] ?? mapping.method}
                  </Badge>
                ))
              )}
            </div>
            <div className="mt-2 text-xs text-muted-foreground">checkout methods posted here</div>
          </CardContent>
        </Card>
      </div>

      {account.note && (
        <Card className="overflow-hidden border-border/70 shadow-sm">
          <CardContent className="p-4 text-sm text-muted-foreground">{account.note}</CardContent>
        </Card>
      )}

      <Card className="mt-6">
        <CardHeader className="pb-3">
          <CardTitle className="flex items-center gap-2">
            <ShieldCheck className="h-4 w-4" /> Account statement
          </CardTitle>
          <CardDescription>
            Most recent 300 entries with a running balance. Export CSV for the full statement; corrections appear as reversals, never edits.
          </CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          {statement.length === 0 ? (
            <div className="p-6">
              <EmptyState
                icon={<Banknote className="h-6 w-6" />}
                title="No ledger activity"
                description="Sales, expenses, transfers, and corrections for this account will appear here."
              />
            </div>
          ) : (
            <>
              <div className="divide-y md:hidden">
                {statement.map((row) => {
                  const { transaction, entry } = row;
                  return (
                    <div key={entry.id} className="space-y-2 p-4">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-1">
                            <Badge variant="secondary">{FINANCE_TRANSACTION_TYPE_LABEL[transaction.type]}</Badge>
                            {reversedIds.has(transaction.id) && <Badge variant="muted">reversed</Badge>}
                          </div>
                          <div className="mt-1.5 text-sm font-medium">{transaction.description}</div>
                          <div className="mt-0.5 text-xs text-muted-foreground">
                            {financeCategoryLabel(transaction.category)}
                            {transaction.createdBy ? ` · ${users.get(transaction.createdBy) ?? 'staff'}` : ''}
                          </div>
                        </div>
                        <div className="shrink-0 text-right tabular-nums">
                          <div
                            className={`text-sm font-semibold ${
                              entry.amountCents > 0 ? 'text-success' : entry.amountCents < 0 ? 'text-destructive' : ''
                            }`}
                          >
                            {entry.amountCents > 0 ? '+' : entry.amountCents < 0 ? '−' : ''}
                            {formatMoney(Math.abs(entry.amountCents), store.currency, sym)}
                          </div>
                          <div className="text-[11px] text-muted-foreground">
                            Bal {formatMoney(row.runningBalanceCents, store.currency, sym)}
                          </div>
                        </div>
                      </div>
                      <div className="flex items-center justify-between gap-2 text-xs tabular-nums text-muted-foreground">
                        <span>{new Date(transaction.occurredAt).toLocaleString()}</span>
                        {canAdjust && REVERSIBLE_TYPES.has(transaction.type) && !reversedIds.has(transaction.id) && (
                          <ReverseTransactionDialog
                            storeId={storeId}
                            transactionId={transaction.id}
                            description={transaction.description}
                          />
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>

              <div className="hidden md:block">
                <Table className="min-w-[720px]">
                  <TableHeader>
                    <TableRow>
                      <TableHead>Date</TableHead>
                      <TableHead>Type</TableHead>
                      <TableHead>Description</TableHead>
                      <TableHead className="text-right">In</TableHead>
                      <TableHead className="text-right">Out</TableHead>
                      <TableHead className="text-right">Balance</TableHead>
                      <TableHead />
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {statement.map((row) => {
                      const { transaction, entry } = row;
                      return (
                        <TableRow key={entry.id}>
                          <TableCell className="whitespace-nowrap text-xs tabular-nums text-muted-foreground">
                            {new Date(transaction.occurredAt).toLocaleString()}
                          </TableCell>
                          <TableCell>
                            <div className="flex flex-wrap items-center gap-1">
                              <Badge variant="secondary">{FINANCE_TRANSACTION_TYPE_LABEL[transaction.type]}</Badge>
                              {reversedIds.has(transaction.id) && <Badge variant="muted">reversed</Badge>}
                            </div>
                          </TableCell>
                          <TableCell className="max-w-[24rem]">
                            <div className="truncate font-medium">{transaction.description}</div>
                            <div className="truncate text-xs text-muted-foreground">
                              {financeCategoryLabel(transaction.category)}
                              {transaction.createdBy ? ` · ${users.get(transaction.createdBy) ?? 'staff'}` : ''}
                            </div>
                          </TableCell>
                          <TableCell className="text-right tabular-nums text-success">
                            {entry.amountCents > 0 ? formatMoney(entry.amountCents, store.currency, sym) : '—'}
                          </TableCell>
                          <TableCell className="text-right tabular-nums text-destructive">
                            {entry.amountCents < 0 ? formatMoney(-entry.amountCents, store.currency, sym) : '—'}
                          </TableCell>
                          <TableCell className="text-right font-semibold tabular-nums">
                            {formatMoney(row.runningBalanceCents, store.currency, sym)}
                          </TableCell>
                          <TableCell className="text-right">
                            {canAdjust && REVERSIBLE_TYPES.has(transaction.type) && !reversedIds.has(transaction.id) && (
                              <ReverseTransactionDialog
                                storeId={storeId}
                                transactionId={transaction.id}
                                description={transaction.description}
                              />
                            )}
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              </div>
            </>
          )}
        </CardContent>
      </Card>

      <Card className="mt-6">
        <CardHeader className="pb-3">
          <CardTitle className="flex items-center gap-2">
            <Scale className="h-4 w-4" /> Reconciliation history
          </CardTitle>
          <CardDescription>Physical counts and their variances. Every count is immutable.</CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          {reconciliations.length === 0 ? (
            <p className="p-4 text-sm text-muted-foreground">No counts recorded yet.</p>
          ) : (
            <Table className="min-w-[620px]">
              <TableHeader>
                <TableRow>
                  <TableHead>Date</TableHead>
                  <TableHead className="text-right">Expected</TableHead>
                  <TableHead className="text-right">Counted</TableHead>
                  <TableHead className="text-right">Variance</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>By / note</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {reconciliations.map((reconciliation) => (
                  <TableRow key={reconciliation.id}>
                    <TableCell className="whitespace-nowrap text-xs tabular-nums text-muted-foreground">
                      {new Date(reconciliation.createdAt).toLocaleString()}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{formatMoney(reconciliation.expectedCents, store.currency, sym)}</TableCell>
                    <TableCell className="text-right tabular-nums">{formatMoney(reconciliation.countedCents, store.currency, sym)}</TableCell>
                    <TableCell className={`text-right font-semibold tabular-nums ${reconciliation.varianceCents < 0 ? 'text-destructive' : reconciliation.varianceCents > 0 ? 'text-success' : ''}`}>
                      {formatMoney(reconciliation.varianceCents, store.currency, sym)}
                    </TableCell>
                    <TableCell>
                      <Badge variant={statusVariant(reconciliation.status)}>{reconciliation.status}</Badge>
                    </TableCell>
                    <TableCell className="max-w-[18rem] text-xs text-muted-foreground">
                      <div>{users.get(reconciliation.reconciledBy) ?? 'staff'}</div>
                      {reconciliation.note && <div className="truncate">{reconciliation.note}</div>}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      <p className="mt-4 flex items-center gap-2 text-xs text-muted-foreground">
        <Undo2 className="h-3.5 w-3.5" /> Ledger lines cannot be edited or deleted. All corrections are append-only reversals retained for audit.
      </p>
    </div>
  );
}
