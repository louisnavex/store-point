'use client';

import * as React from 'react';
import { ArrowLeftRight, Banknote, Search, X } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';
import { Input } from '@/components/ui/input';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { FINANCE_TRANSACTION_TYPE_LABEL, financeCategoryLabel } from '@/lib/finance-meta';
import type { FinanceTransactionRow } from '@/lib/db/repositories/finance.repo';
import type { FinanceTransactionType } from '@/lib/types';
import { formatMoney } from '@/lib/utils';
import { ReverseTransactionDialog } from './reverse-transaction-dialog';

const REVERSIBLE_TYPES = new Set<FinanceTransactionType>([
  'expense',
  'owner_draw',
  'transfer',
  'capital',
  'adjustment',
  'opening',
  'reconciliation',
]);

type TypeFilter = 'all' | 'sales' | 'expenses' | 'transfers' | 'other';

function typeVariant(type: FinanceTransactionType) {
  if (type === 'sale' || type === 'capital' || type === 'opening') return 'success' as const;
  if (type === 'refund' || type === 'sale_purge' || type === 'owner_draw') return 'destructive' as const;
  if (type === 'expense') return 'warning' as const;
  if (type === 'adjustment' || type === 'reconciliation') return 'secondary' as const;
  return 'muted' as const;
}

export function FinanceLedgerClient({
  storeId,
  currency,
  sym,
  transactions,
  accounts,
  reversedIds,
  canAdjust,
}: {
  storeId: string;
  currency: string;
  sym: string | undefined;
  transactions: FinanceTransactionRow[];
  accounts: Array<{ id: string; name: string }>;
  reversedIds: string[];
  canAdjust: boolean;
}) {
  const [query, setQuery] = React.useState('');
  const [typeFilter, setTypeFilter] = React.useState<TypeFilter>('all');
  const [accountFilter, setAccountFilter] = React.useState('all');
  const reversedSet = React.useMemo(() => new Set(reversedIds), [reversedIds]);

  const filtered = React.useMemo(() => {
    const q = query.trim().toLowerCase();
    return transactions.filter((tx) => {
      if (typeFilter === 'sales' && tx.type !== 'sale' && tx.type !== 'refund' && tx.type !== 'sale_purge') {
        return false;
      }
      if (typeFilter === 'expenses' && tx.type !== 'expense' && tx.type !== 'owner_draw') {
        return false;
      }
      if (typeFilter === 'transfers' && tx.type !== 'transfer') {
        return false;
      }
      if (
        typeFilter === 'other' &&
        (tx.type === 'sale' ||
          tx.type === 'refund' ||
          tx.type === 'sale_purge' ||
          tx.type === 'expense' ||
          tx.type === 'owner_draw' ||
          tx.type === 'transfer')
      ) {
        return false;
      }

      if (accountFilter !== 'all' && !tx.entries.some((e) => e.accountId === accountFilter)) {
        return false;
      }

      if (!q) return true;
      const categoryText = financeCategoryLabel(tx.category).toLowerCase();
      const typeText = FINANCE_TRANSACTION_TYPE_LABEL[tx.type].toLowerCase();
      const accountText = tx.entries.map((e) => e.accountName.toLowerCase()).join(' ');
      return (
        tx.description.toLowerCase().includes(q) ||
        categoryText.includes(q) ||
        typeText.includes(q) ||
        accountText.includes(q)
      );
    });
  }, [transactions, query, typeFilter, accountFilter]);

  return (
    <Card className="overflow-hidden border-border/70 shadow-sm">
      <CardHeader className="pb-3">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <CardTitle className="flex items-center gap-2">
              <Banknote className="h-4 w-4" /> Ledger activity
            </CardTitle>
            <CardDescription>
              Latest {transactions.length} postings across every account. Search, filter, or reverse mistaken entries.
            </CardDescription>
          </div>
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <div className="relative w-full sm:w-56">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search description, account…"
                className="h-9 pl-9 pr-8"
                aria-label="Search ledger activity"
              />
              {query && (
                <button
                  type="button"
                  onClick={() => setQuery('')}
                  className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-0.5 text-muted-foreground hover:text-foreground"
                  aria-label="Clear ledger search"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
            {accounts.length > 1 && (
              <select
                value={accountFilter}
                onChange={(e) => setAccountFilter(e.target.value)}
                aria-label="Filter by account"
                className="h-9 rounded-md border border-input bg-background px-3 text-xs font-medium text-foreground focus:outline-none focus:ring-2 focus:ring-ring"
              >
                <option value="all">All accounts</option>
                {accounts.map((acc) => (
                  <option key={acc.id} value={acc.id}>
                    {acc.name}
                  </option>
                ))}
              </select>
            )}
          </div>
        </div>

        {transactions.length > 0 && (
          <div className="scroll-thin mt-2 flex items-center gap-1 overflow-x-auto rounded-lg border bg-muted/40 p-1">
            {(
              [
                { id: 'all', label: 'All postings' },
                { id: 'sales', label: 'Sales & refunds' },
                { id: 'expenses', label: 'Expenses & draws' },
                { id: 'transfers', label: 'Transfers' },
                { id: 'other', label: 'Capital & adjustments' },
              ] as const
            ).map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setTypeFilter(item.id)}
                className={`inline-flex h-8 shrink-0 items-center whitespace-nowrap rounded-md px-3 text-xs font-medium transition-colors ${
                  typeFilter === item.id
                    ? 'bg-background text-foreground shadow-sm'
                    : 'text-muted-foreground hover:text-foreground'
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>
        )}
      </CardHeader>

      <CardContent className="p-0">
        {filtered.length === 0 ? (
          <div className="p-6">
            <EmptyState
              icon={<ArrowLeftRight className="h-6 w-6" />}
              title={transactions.length === 0 ? 'Nothing posted yet' : 'No matching postings'}
              description={
                transactions.length === 0
                  ? 'Sales post automatically. Use Record money out for purchases, rent, wages, and withdrawals.'
                  : 'Try another search term, account, or transaction type.'
              }
            />
          </div>
        ) : (
          <>
            {/* Mobile Cards */}
            <div className="divide-y md:hidden">
              {filtered.map((transaction) => {
                const net = transaction.entries.reduce((total, entry) => total + entry.amountCents, 0);
                const accountNames = transaction.entries.map((entry) => entry.accountName).join(' → ');
                const isReversed = reversedSet.has(transaction.id);
                const canReverse =
                  canAdjust && REVERSIBLE_TYPES.has(transaction.type) && !isReversed;
                const formattedAmount =
                  transaction.type === 'transfer'
                    ? formatMoney(transaction.amountCents, currency, sym)
                    : `${net > 0 ? '+' : net < 0 ? '−' : ''}${formatMoney(Math.abs(net), currency, sym)}`;

                return (
                  <div key={transaction.id} className="space-y-2 p-4">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <Badge variant={typeVariant(transaction.type)}>
                            {FINANCE_TRANSACTION_TYPE_LABEL[transaction.type]}
                          </Badge>
                          {isReversed && <Badge variant="muted">reversed</Badge>}
                        </div>
                        <div className="mt-1.5 text-sm font-medium">{transaction.description}</div>
                        <div className="mt-0.5 text-xs text-muted-foreground">
                          {financeCategoryLabel(transaction.category)} · {accountNames}
                        </div>
                      </div>
                      <div
                        className={`shrink-0 text-right text-sm font-semibold tabular-nums ${
                          net < 0 ? 'text-destructive' : net > 0 ? 'text-success' : ''
                        }`}
                      >
                        {formattedAmount}
                      </div>
                    </div>
                    <div className="flex items-center justify-between gap-2 pt-1 text-xs tabular-nums text-muted-foreground">
                      <span>{new Date(transaction.occurredAt).toLocaleString()}</span>
                      {canReverse && (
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

            {/* Desktop Table */}
            <div className="hidden md:block">
              <Table className="min-w-[680px]">
                <TableHeader>
                  <TableRow>
                    <TableHead>Date</TableHead>
                    <TableHead>Type</TableHead>
                    <TableHead>Description</TableHead>
                    <TableHead>Account</TableHead>
                    <TableHead className="text-right">Amount</TableHead>
                    {canAdjust && <TableHead className="text-right" />}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {filtered.map((transaction) => {
                    const net = transaction.entries.reduce((total, entry) => total + entry.amountCents, 0);
                    const accountNames = transaction.entries.map((entry) => entry.accountName).join(' → ');
                    const isReversed = reversedSet.has(transaction.id);
                    const canReverse =
                      canAdjust && REVERSIBLE_TYPES.has(transaction.type) && !isReversed;
                    return (
                      <TableRow key={transaction.id}>
                        <TableCell className="whitespace-nowrap text-xs tabular-nums text-muted-foreground">
                          {new Date(transaction.occurredAt).toLocaleString()}
                        </TableCell>
                        <TableCell>
                          <div className="flex flex-wrap items-center gap-1">
                            <Badge variant={typeVariant(transaction.type)}>
                              {FINANCE_TRANSACTION_TYPE_LABEL[transaction.type]}
                            </Badge>
                            {isReversed && <Badge variant="muted">reversed</Badge>}
                          </div>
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
                        <TableCell
                          className={`text-right font-semibold tabular-nums ${
                            net < 0 ? 'text-destructive' : net > 0 ? 'text-success' : ''
                          }`}
                        >
                          {transaction.type === 'transfer'
                            ? formatMoney(transaction.amountCents, currency, sym)
                            : `${net > 0 ? '+' : net < 0 ? '−' : ''}${formatMoney(Math.abs(net), currency, sym)}`}
                        </TableCell>
                        {canAdjust && (
                          <TableCell className="text-right">
                            {canReverse && (
                              <ReverseTransactionDialog
                                storeId={storeId}
                                transactionId={transaction.id}
                                description={transaction.description}
                              />
                            )}
                          </TableCell>
                        )}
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
  );
}
