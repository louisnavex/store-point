// Finance / treasury repository (store-scoped).
//
// Design rules enforced here:
//  - Money balances are derived from an append-only `finance_entries` journal.
//  - Every write that changes money runs through a single SQLite transaction.
//  - Automatic postings from sales/refunds/purges are idempotent per source.
//  - Corrections are reversals, never edits.
//  - Sensitive operations re-check the actor's database membership + permission
//    (defence in depth on top of the server-action guards).

import type { Database as DB } from 'better-sqlite3';
import { getDB } from '../sqlite';
import { newId } from '../../ids';
import { writeTx, type OutboxEntry } from './_tx';
import { recordInTx, type RecordAuditInput } from './audit.repo';
import { can, rolesOf, Permission, type PermissionKey } from '../../rbac';
import {
  nowISO,
  type FinanceAccount,
  type FinanceAccountKind,
  type FinanceEntry,
  type FinancePaymentAccount,
  type FinanceReconciliation,
  type FinanceTransaction,
  type FinanceTransactionType,
  type InventoryAudit,
  type PaymentMethod,
  type Product,
  type Refund,
  type Sale,
} from '../../types';

// ---------------------------------------------------------------------------
// Shared shapes
// ---------------------------------------------------------------------------

export interface FinanceAccountWithBalance extends FinanceAccount {
  balanceCents: number;
}

export interface FinanceTransactionRow extends FinanceTransaction {
  entries: Array<FinanceEntry & { accountName: string }>;
}

export interface FinanceStatementRow {
  transaction: FinanceTransaction;
  entry: FinanceEntry;
  runningBalanceCents: number;
}

export interface FinanceExportEntry {
  transactionId: string;
  occurredAt: string;
  type: FinanceTransactionType;
  category: string;
  description: string;
  currency: string;
  sourceType: string | null;
  sourceId: string | null;
  accountId: string;
  accountName: string;
  amountCents: number;
  memo: string;
}

export interface FinanceSummary {
  accounts: FinanceAccountWithBalance[];
  cashCents: number;
  inventoryCostCents: number;
  inventoryRetailCents: number;
  totalFinanceCents: number;
  /** Received stock not yet paid to suppliers. */
  payablesCents: number;
  /** Cash + inventory at cost − supplier payables. */
  netFinanceCents: number;
  monthInflowCents: number;
  monthOutflowCents: number;
  monthExpenseCents: number;
  monthSalesCents: number;
  monthRefundCents: number;
  lastActivityAt: string | null;
}

export interface FinanceDailyPoint {
  date: string;
  label: string;
  inflowCents: number;
  outflowCents: number;
  netCents: number;
  balanceCents: number;
}

export interface FinanceExpenseBucket {
  category: string;
  cents: number;
  count: number;
}

export interface FinancePlatformRow {
  storeId: string;
  storeName: string;
  currency: string;
  cashCents: number;
  inventoryCostCents: number;
  totalFinanceCents: number;
  payablesCents: number;
  netFinanceCents: number;
  monthExpenseCents: number;
  transactionCount: number;
}

export interface FinancePlatformSummary {
  rows: FinancePlatformRow[];
  cashCents: number;
  inventoryCostCents: number;
  totalFinanceCents: number;
  payablesCents: number;
  netFinanceCents: number;
  monthExpenseCents: number;
  /** Every currency present in the roll-up. Totals assume a common currency. */
  currencies: string[];
}

export interface RestockLineInput {
  productId: string;
  qty: number;
  unitCostCents: number;
}

export interface PostTransactionInput {
  storeId: string;
  type: FinanceTransactionType;
  category: string;
  description: string;
  amountCents: number;
  occurredAt: string;
  createdBy: string | null;
  sourceType?: string | null;
  sourceId?: string | null;
  reversalOfId?: string | null;
  metadata?: Record<string, unknown>;
  entries: Array<{ accountId: string; amountCents: number; memo?: string }>;
}

function startOfMonthISO(ref = new Date()): string {
  return new Date(ref.getFullYear(), ref.getMonth(), 1).toISOString();
}

function startOfDay(d: Date): Date {
  const x = new Date(d);
  x.setHours(0, 0, 0, 0);
  return x;
}

// ---------------------------------------------------------------------------
// Permission / membership helpers (run inside an open transaction)
// ---------------------------------------------------------------------------

function actorRolesInTx(d: DB, storeId: string, actorId: string) {
  const user = d
    .prepare<[string], { isRoot: number }>(
      'SELECT isRoot FROM users WHERE id=? AND deletedAt IS NULL',
    )
    .get(actorId);
  if (!user) return undefined;
  if (user.isRoot === 1) return ['ROOT_ADMIN' as const];
  const membership = d
    .prepare<[string, string], { role: import('../../types').Role; rolesJson: string | null }>(
      `SELECT role, rolesJson FROM memberships
       WHERE storeId=? AND userId=? AND active=1 AND deletedAt IS NULL`,
    )
    .get(storeId, actorId);
  if (!membership) return undefined;
  return rolesOf(membership);
}

function assertFinancePermission(
  d: DB,
  storeId: string,
  actorId: string,
  permission: PermissionKey,
): void {
  const roles = actorRolesInTx(d, storeId, actorId);
  if (!roles || !can(roles, permission)) {
    throw new Error('You do not have permission to perform this finance action.');
  }
}

/** Audit finance changes with the actor email resolved in the same transaction. */
function recordFinanceAuditInTx(
  d: DB,
  input: Omit<RecordAuditInput, 'actorEmail'> & { actorId: string },
): ReturnType<typeof recordInTx> {
  const actor = d
    .prepare<[string], { email: string }>('SELECT email FROM users WHERE id=?')
    .get(input.actorId);
  return recordInTx(d, { ...input, actorEmail: actor?.email ?? null });
}

// ---------------------------------------------------------------------------
// Default accounts / payment routing
// ---------------------------------------------------------------------------

const DEFAULT_ACCOUNTS: Array<{ name: string; kind: FinanceAccountKind; provider: string }> = [
  { name: 'Cash Drawer', kind: 'cash', provider: '' },
  { name: 'Bank Account', kind: 'bank', provider: '' },
  { name: 'Mobile Money / Online POS', kind: 'mobile', provider: '' },
];

const METHOD_KIND: Record<PaymentMethod, FinanceAccountKind> = {
  cash: 'cash',
  mobile: 'mobile',
  card: 'bank',
  other: 'cash',
};

/**
 * Make sure a store has usable money accounts and a routing rule for every
 * payment method. Runs INSIDE an existing transaction and returns outbox rows
 * for anything it creates. Idempotent — safe to call on every checkout.
 */
export function ensureFinanceDefaultsInTx(d: DB, storeId: string): OutboxEntry[] {
  const outbox: OutboxEntry[] = [];
  const now = nowISO();

  let accounts = d
    .prepare<[string], FinanceAccount>(
      `SELECT * FROM finance_accounts WHERE storeId=? AND status != 'archived' ORDER BY createdAt ASC`,
    )
    .all(storeId);

  if (accounts.length === 0) {
    const insert = d.prepare(
      `INSERT INTO finance_accounts(id,storeId,name,kind,provider,accountRef,note,status,createdBy,createdAt,updatedAt)
       VALUES(?,?,?,?,?,'','','active',NULL,?,?)`,
    );
    for (const def of DEFAULT_ACCOUNTS) {
      const account: FinanceAccount = {
        id: newId(),
        storeId,
        name: def.name,
        kind: def.kind,
        provider: def.provider,
        accountRef: '',
        note: 'Provisioned automatically for payment routing.',
        status: 'active',
        createdBy: null,
        createdAt: now,
        updatedAt: now,
      };
      insert.run(
        account.id,
        account.storeId,
        account.name,
        account.kind,
        account.provider,
        account.createdAt,
        account.updatedAt,
      );
      outbox.push({ op: 'upsert', collection: 'FinanceAccount', docId: account.id, payload: account });
      accounts.push(account);
    }
  }

  const mappings = d
    .prepare<[string], FinancePaymentAccount>(
      'SELECT * FROM finance_payment_accounts WHERE storeId=?',
    )
    .all(storeId);
  const mappedMethods = new Set(mappings.map((m) => m.method));

  for (const method of Object.keys(METHOD_KIND) as PaymentMethod[]) {
    if (mappedMethods.has(method)) continue;
    const desiredKind = METHOD_KIND[method];
    const account =
      accounts.find((a) => a.kind === desiredKind) ??
      accounts.find((a) => a.kind === 'cash') ??
      accounts[0];
    if (!account) continue;
    const mapping: FinancePaymentAccount = {
      id: newId(),
      storeId,
      method,
      accountId: account.id,
      updatedBy: null,
      updatedAt: now,
    };
    d.prepare(
      `INSERT INTO finance_payment_accounts(id,storeId,method,accountId,updatedBy,updatedAt)
       VALUES(?,?,?,?,?,?)`,
    ).run(mapping.id, mapping.storeId, mapping.method, mapping.accountId, null, mapping.updatedAt);
    outbox.push({
      op: 'upsert',
      collection: 'FinancePaymentAccount',
      docId: mapping.id,
      payload: mapping,
    });
  }

  return outbox;
}

export function ensureFinanceDefaults(storeId: string): void {
  writeTx((d) => ({
    result: undefined,
    outbox: ensureFinanceDefaultsInTx(d, storeId),
  }));
}

function accountForMethodInTx(
  d: DB,
  storeId: string,
  method: PaymentMethod | 'split',
): FinanceAccount {
  const effectiveMethod: PaymentMethod = method === 'split' ? 'cash' : method;
  const mapping = d
    .prepare<[string, string], FinancePaymentAccount>(
      'SELECT * FROM finance_payment_accounts WHERE storeId=? AND method=?',
    )
    .get(storeId, effectiveMethod);
  if (mapping) {
    const account = d
      .prepare<[string, string], FinanceAccount>(
        'SELECT * FROM finance_accounts WHERE storeId=? AND id=?',
      )
      .get(storeId, mapping.accountId);
    if (account) return account;
  }
  // Final fallback: first active account.
  const fallback = d
    .prepare<[string], FinanceAccount>(
      `SELECT * FROM finance_accounts WHERE storeId=? AND status != 'archived'
       ORDER BY CASE kind WHEN 'cash' THEN 0 WHEN 'mobile' THEN 1 ELSE 2 END, createdAt ASC LIMIT 1`,
    )
    .get(storeId);
  if (!fallback) throw new Error('No finance account is configured for this store.');
  return fallback;
}

// ---------------------------------------------------------------------------
// Posting primitives
// ---------------------------------------------------------------------------

/**
 * Insert a journal header + its signed lines in the caller's transaction.
 * Does not perform permission checks; callers are responsible.
 */
export function postTransactionInTx(
  d: DB,
  input: PostTransactionInput,
): { transaction: FinanceTransaction; entries: FinanceEntry[]; outbox: OutboxEntry[] } {
  if (!Number.isInteger(input.amountCents) || input.amountCents < 0) {
    throw new Error('Invalid transaction amount.');
  }
  if (input.entries.length === 0) throw new Error('A finance transaction needs at least one line.');

  const store = d
    .prepare<[string], { currency: string }>('SELECT currency FROM stores WHERE id=? AND deletedAt IS NULL')
    .get(input.storeId);
  if (!store) throw new Error('Store not found.');

  // Validate every account belongs to this store before writing anything.
  for (const line of input.entries) {
    if (!Number.isInteger(line.amountCents)) throw new Error('Invalid ledger line amount.');
    const account = d
      .prepare<[string, string], { id: string }>(
        'SELECT id FROM finance_accounts WHERE storeId=? AND id=?',
      )
      .get(input.storeId, line.accountId);
    if (!account) throw new Error('Ledger account does not belong to this store.');
  }

  const now = nowISO();
  const transaction: FinanceTransaction = {
    id: newId(),
    storeId: input.storeId,
    type: input.type,
    category: input.category,
    description: input.description.trim(),
    amountCents: input.amountCents,
    currency: store.currency,
    occurredAt: input.occurredAt,
    createdBy: input.createdBy,
    sourceType: input.sourceType ?? null,
    sourceId: input.sourceId ?? null,
    reversalOfId: input.reversalOfId ?? null,
    metadataJson: JSON.stringify(input.metadata ?? {}),
    createdAt: now,
  };

  d.prepare(
    `INSERT INTO finance_transactions(id,storeId,type,category,description,amountCents,currency,occurredAt,createdBy,sourceType,sourceId,reversalOfId,metadataJson,createdAt)
     VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
  ).run(
    transaction.id,
    transaction.storeId,
    transaction.type,
    transaction.category,
    transaction.description,
    transaction.amountCents,
    transaction.currency,
    transaction.occurredAt,
    transaction.createdBy,
    transaction.sourceType,
    transaction.sourceId,
    transaction.reversalOfId,
    transaction.metadataJson,
    transaction.createdAt,
  );

  const entries: FinanceEntry[] = [];
  const entryStmt = d.prepare(
    `INSERT INTO finance_entries(id,storeId,transactionId,accountId,amountCents,memo,createdAt)
     VALUES(?,?,?,?,?,?,?)`,
  );
  for (const line of input.entries) {
    if (line.amountCents === 0) continue;
    const entry: FinanceEntry = {
      id: newId(),
      storeId: input.storeId,
      transactionId: transaction.id,
      accountId: line.accountId,
      amountCents: line.amountCents,
      memo: line.memo ?? transaction.description,
      createdAt: now,
    };
    entryStmt.run(
      entry.id,
      entry.storeId,
      entry.transactionId,
      entry.accountId,
      entry.amountCents,
      entry.memo,
      entry.createdAt,
    );
    entries.push(entry);
  }

  return {
    transaction,
    entries,
    outbox: [
      { op: 'upsert', collection: 'FinanceTransaction', docId: transaction.id, payload: transaction },
      ...entries.map<OutboxEntry>((entry) => ({
        op: 'upsert',
        collection: 'FinanceEntry',
        docId: entry.id,
        payload: entry,
      })),
    ],
  };
}

// ---------------------------------------------------------------------------
// Automatic sale / refund / purge postings
// ---------------------------------------------------------------------------

/** Credit the account(s) mapped to the sale's payment method(s). Idempotent. */
export function postSaleInTx(d: DB, sale: Sale): OutboxEntry[] {
  const existing = d
    .prepare<[string, string], { id: string }>(
      `SELECT id FROM finance_transactions
       WHERE storeId=? AND sourceType='Sale' AND sourceId=? AND type='sale'`,
    )
    .get(sale.storeId, sale.id);
  if (existing) return [];
  if (sale.totalCents <= 0) return [];

  const outbox = ensureFinanceDefaultsInTx(d, sale.storeId);
  const splitRows = d
    .prepare<[string, string], { method: PaymentMethod; amountCents: number }>(
      `SELECT method, amountCents FROM sale_payments WHERE storeId=? AND saleId=? ORDER BY rowid ASC`,
    )
    .all(sale.storeId, sale.id);

  let entries: Array<{ accountId: string; amountCents: number; memo: string }>;
  if (splitRows.length > 0) {
    const byAccount = new Map<string, { amountCents: number; methods: Set<string> }>();
    for (const sp of splitRows) {
      if (sp.amountCents <= 0) continue;
      const acct = accountForMethodInTx(d, sale.storeId, sp.method);
      const cur = byAccount.get(acct.id) ?? { amountCents: 0, methods: new Set<string>() };
      cur.amountCents += sp.amountCents;
      cur.methods.add(sp.method);
      byAccount.set(acct.id, cur);
    }
    entries = Array.from(byAccount.entries()).map(([accountId, agg]) => ({
      accountId,
      amountCents: agg.amountCents,
      memo:
        splitRows.length > 1
          ? `Sale ${sale.receiptNumber} (${Array.from(agg.methods).join('+')})`
          : `Sale ${sale.receiptNumber}`,
    }));
  } else {
    const account = accountForMethodInTx(d, sale.storeId, sale.paymentMethod);
    entries = [
      {
        accountId: account.id,
        amountCents: sale.totalCents,
        memo: `Sale ${sale.receiptNumber}`,
      },
    ];
  }

  if (entries.length === 0) return outbox;

  const posted = postTransactionInTx(d, {
    storeId: sale.storeId,
    type: 'sale',
    category: 'sales',
    description: `Sale ${sale.receiptNumber}`,
    amountCents: sale.totalCents,
    occurredAt: sale.createdAt,
    createdBy: sale.cashierId,
    sourceType: 'Sale',
    sourceId: sale.id,
    metadata: {
      receiptNumber: sale.receiptNumber,
      paymentMethod: sale.paymentMethod,
      subtotalCents: sale.subtotalCents,
      discountCents: sale.discountCents,
    },
    entries,
  });
  return [...outbox, ...posted.outbox];
}

/**
 * Debit the account(s) that received the original sale (proportionally if split).
 * Idempotent per refund id.
 */
export function postRefundInTx(d: DB, refund: Refund, sale: Sale): OutboxEntry[] {
  const existing = d
    .prepare<[string, string], { id: string }>(
      `SELECT id FROM finance_transactions
       WHERE storeId=? AND sourceType='Refund' AND sourceId=? AND type='refund'`,
    )
    .get(refund.storeId, refund.id);
  if (existing) return [];
  if (refund.totalRefundCents <= 0) return [];

  const outbox = ensureFinanceDefaultsInTx(d, refund.storeId);
  const originals = d
    .prepare<[string, string], { accountId: string; amountCents: number }>(
      `SELECT e.accountId AS accountId, e.amountCents AS amountCents
       FROM finance_entries e
       JOIN finance_transactions t ON t.id=e.transactionId
       WHERE t.storeId=? AND t.sourceType='Sale' AND t.sourceId=? AND t.type='sale'
       ORDER BY e.createdAt ASC`,
    )
    .all(refund.storeId, sale.id);

  let entries: Array<{ accountId: string; amountCents: number; memo: string }>;
  if (originals.length <= 1) {
    const account = originals[0]
      ? { id: originals[0].accountId }
      : accountForMethodInTx(d, refund.storeId, sale.paymentMethod);
    entries = [
      {
        accountId: account.id,
        amountCents: -refund.totalRefundCents,
        memo: `Refund · ${sale.receiptNumber}`,
      },
    ];
  } else {
    const totalOrig = originals.reduce((s, o) => s + Math.max(0, o.amountCents), 0);
    if (totalOrig <= 0) {
      const account = accountForMethodInTx(d, refund.storeId, sale.paymentMethod);
      entries = [
        {
          accountId: account.id,
          amountCents: -refund.totalRefundCents,
          memo: `Refund · ${sale.receiptNumber}`,
        },
      ];
    } else {
      const shares = originals.map((o) => ({
        accountId: o.accountId,
        origCents: o.amountCents,
        share: Math.floor((refund.totalRefundCents * Math.max(0, o.amountCents)) / totalOrig),
      }));
      const allocated = shares.reduce((s, x) => s + x.share, 0);
      const remainder = refund.totalRefundCents - allocated;
      if (remainder > 0) {
        let largest = shares[0]!;
        for (const s of shares) {
          if (s.origCents > largest.origCents) largest = s;
        }
        largest.share += remainder;
      }
      entries = shares
        .filter((s) => s.share > 0)
        .map((s) => ({
          accountId: s.accountId,
          amountCents: -s.share,
          memo: `Refund · ${sale.receiptNumber}`,
        }));
    }
  }

  const posted = postTransactionInTx(d, {
    storeId: refund.storeId,
    type: 'refund',
    category: 'refunds',
    description: `Refund · ${sale.receiptNumber}`,
    amountCents: refund.totalRefundCents,
    occurredAt: refund.createdAt,
    createdBy: refund.cashierId,
    sourceType: 'Refund',
    sourceId: refund.id,
    metadata: { saleId: sale.id, reason: refund.reason },
    entries,
  });
  return [...outbox, ...posted.outbox];
}

/**
 * Reverse whatever net cash from a sale still remains after its refunds.
 * Purging a sale must not leave phantom money in the ledger. Idempotent.
 */
export function postSalePurgeInTx(
  d: DB,
  sale: Sale,
  actorId: string,
  reason: string,
): OutboxEntry[] {
  const existing = d
    .prepare<[string, string], { id: string }>(
      `SELECT id FROM finance_transactions
       WHERE storeId=? AND sourceType='SalePurge' AND sourceId=? AND type='sale_purge'`,
    )
    .get(sale.storeId, sale.id);
  if (existing) return [];

  const originals = d
    .prepare<[string, string], { accountId: string; amountCents: number }>(
      `SELECT e.accountId AS accountId, e.amountCents AS amountCents
       FROM finance_entries e
       JOIN finance_transactions t ON t.id=e.transactionId
       WHERE t.storeId=? AND t.sourceType='Sale' AND t.sourceId=? AND t.type='sale'
       ORDER BY e.createdAt ASC`,
    )
    .all(sale.storeId, sale.id);
  if (originals.length === 0) return [];

  const refundEntries = d
    .prepare<[string, string], { accountId: string; refunded: number }>(
      `SELECT e.accountId AS accountId, COALESCE(SUM(-e.amountCents), 0) AS refunded
       FROM finance_entries e
       JOIN finance_transactions t ON t.id=e.transactionId
       WHERE t.storeId=? AND t.type='refund'
         AND t.sourceId IN (SELECT id FROM refunds WHERE saleId=?)
       GROUP BY e.accountId`,
    )
    .all(sale.storeId, sale.id);
  const refundedByAccount = new Map(refundEntries.map((r) => [r.accountId, Number(r.refunded)]));

  const entries: Array<{ accountId: string; amountCents: number; memo: string }> = [];
  let totalRemaining = 0;
  for (const orig of originals) {
    const net = orig.amountCents - (refundedByAccount.get(orig.accountId) ?? 0);
    if (net > 0) {
      totalRemaining += net;
      entries.push({
        accountId: orig.accountId,
        amountCents: -net,
        memo: `Purged sale ${sale.receiptNumber}`,
      });
    }
  }
  if (totalRemaining <= 0 || entries.length === 0) return [];

  const posted = postTransactionInTx(d, {
    storeId: sale.storeId,
    type: 'sale_purge',
    category: 'sale_purge',
    description: `Sale purged · ${sale.receiptNumber}`,
    amountCents: totalRemaining,
    occurredAt: nowISO(),
    createdBy: actorId,
    sourceType: 'SalePurge',
    sourceId: sale.id,
    metadata: { receiptNumber: sale.receiptNumber, reason },
    entries,
  });
  return posted.outbox;
}

// ---------------------------------------------------------------------------
// Read models
// ---------------------------------------------------------------------------

export const financeRepo = {
  ensureDefaults(storeId: string): void {
    ensureFinanceDefaults(storeId);
  },

  listAccounts(storeId: string, includeArchived = false): FinanceAccountWithBalance[] {
    const rows = getDB()
      .prepare<[string], FinanceAccount & { balanceCents: number }>(
        `SELECT a.*, COALESCE(SUM(e.amountCents), 0) AS balanceCents
         FROM finance_accounts a
         LEFT JOIN finance_entries e ON e.accountId = a.id AND e.storeId = a.storeId
         WHERE a.storeId = ? ${includeArchived ? '' : "AND a.status != 'archived'"}
         GROUP BY a.id
         ORDER BY CASE a.status WHEN 'active' THEN 0 ELSE 1 END,
                  CASE a.kind WHEN 'cash' THEN 0 WHEN 'mobile' THEN 1 WHEN 'bank' THEN 2 ELSE 3 END,
                  a.name COLLATE NOCASE`,
      )
      .all(storeId);
    return rows.map((row) => ({ ...row, balanceCents: Number(row.balanceCents) }));
  },

  account(storeId: string, id: string): FinanceAccountWithBalance | undefined {
    return this.listAccounts(storeId, true).find((a) => a.id === id);
  },

  balance(storeId: string, accountId: string): number {
    return Number(
      getDB()
        .prepare<[string, string], { balance: number | null }>(
          `SELECT COALESCE(SUM(amountCents), 0) AS balance
           FROM finance_entries WHERE storeId=? AND accountId=?`,
        )
        .get(storeId, accountId)?.balance ?? 0,
    );
  },

  mappings(storeId: string): Array<FinancePaymentAccount & { accountName: string }> {
    return getDB()
      .prepare<[string], FinancePaymentAccount & { accountName: string }>(
        `SELECT m.*, a.name AS accountName
         FROM finance_payment_accounts m
         JOIN finance_accounts a ON a.id = m.accountId
         WHERE m.storeId=?`,
      )
      .all(storeId);
  },

  summary(storeId: string): FinanceSummary {
    const accounts = this.listAccounts(storeId);
    const cashCents = accounts.reduce((total, account) => total + account.balanceCents, 0);
    const inventory = getDB()
      .prepare<[string], { cost: number | null; retail: number | null }>(
        `SELECT COALESCE(SUM(costCents * stockQty), 0) AS cost,
                COALESCE(SUM(sellCents * stockQty), 0) AS retail
         FROM products
         WHERE storeId=? AND deletedAt IS NULL AND active=1 AND trackStock=1`,
      )
      .get(storeId);
    const monthStart = startOfMonthISO();
    const flow = getDB()
      .prepare<[string, string], {
        inflow: number | null;
        outflow: number | null;
        expenses: number | null;
        sales: number | null;
        refunds: number | null;
      }>(
        `SELECT
           COALESCE(SUM(CASE WHEN e.amountCents > 0 AND t.type != 'transfer' THEN e.amountCents ELSE 0 END), 0) AS inflow,
           COALESCE(SUM(CASE WHEN e.amountCents < 0 AND t.type != 'transfer' THEN -e.amountCents ELSE 0 END), 0) AS outflow,
           COALESCE(SUM(
             CASE
               WHEN t.type IN ('expense','owner_draw') THEN t.amountCents
               WHEN t.type='reversal' AND EXISTS (
                 SELECT 1 FROM finance_transactions o
                 WHERE o.id=t.reversalOfId AND o.storeId=t.storeId
                   AND o.type IN ('expense','owner_draw')
               ) THEN -t.amountCents
               ELSE 0
             END
           ), 0) AS expenses,
           COALESCE(SUM(CASE WHEN t.type='sale' THEN t.amountCents ELSE 0 END), 0) AS sales,
           COALESCE(SUM(CASE WHEN t.type IN ('refund','sale_purge') THEN t.amountCents ELSE 0 END), 0) AS refunds
         FROM finance_entries e
         JOIN finance_transactions t ON t.id=e.transactionId
         WHERE e.storeId=? AND t.occurredAt >= ?`,
      )
      .get(storeId, monthStart);
    const last = getDB()
      .prepare<[string], { last: string | null }>(
        'SELECT MAX(occurredAt) AS last FROM finance_transactions WHERE storeId=?',
      )
      .get(storeId);
    const inventoryCostCents = Number(inventory?.cost ?? 0);
    const payables = getDB()
      .prepare<[string], { total: number | null }>(
        `SELECT COALESCE(SUM(receivedCents), 0) AS total
         FROM purchase_orders
         WHERE storeId=? AND status != 'cancelled' AND paymentStatus='unpaid'`,
      )
      .get(storeId);
    const payablesCents = Number(payables?.total ?? 0);
    return {
      accounts,
      cashCents,
      inventoryCostCents,
      inventoryRetailCents: Number(inventory?.retail ?? 0),
      totalFinanceCents: cashCents + inventoryCostCents,
      payablesCents,
      netFinanceCents: cashCents + inventoryCostCents - payablesCents,
      monthInflowCents: Number(flow?.inflow ?? 0),
      monthOutflowCents: Number(flow?.outflow ?? 0),
      monthExpenseCents: Number(flow?.expenses ?? 0),
      monthSalesCents: Number(flow?.sales ?? 0),
      monthRefundCents: Number(flow?.refunds ?? 0),
      lastActivityAt: last?.last ?? null,
    };
  },

  recentTransactions(storeId: string, limit = 50): FinanceTransactionRow[] {
    const capped = Math.min(Math.max(limit, 1), 200);
    const transactions = getDB()
      .prepare<[string, number], FinanceTransaction>(
        `SELECT * FROM finance_transactions
         WHERE storeId=? ORDER BY occurredAt DESC, createdAt DESC LIMIT ?`,
      )
      .all(storeId, capped);
    const entryStmt = getDB().prepare<[string], FinanceEntry & { accountName: string }>(
      `SELECT e.*, a.name AS accountName
       FROM finance_entries e
       JOIN finance_accounts a ON a.id=e.accountId
       WHERE e.transactionId=? ORDER BY e.createdAt ASC`,
    );
    return transactions.map((transaction) => ({
      ...transaction,
      entries: entryStmt.all(transaction.id),
    }));
  },

  exportEntries(
    storeId: string,
    fromISO: string,
    toExclusiveISO: string,
    accountId?: string,
  ): FinanceExportEntry[] {
    const accountFilter = accountId ? 'AND e.accountId=?' : '';
    const params = accountId
      ? [storeId, fromISO, toExclusiveISO, accountId]
      : [storeId, fromISO, toExclusiveISO];
    return getDB()
      .prepare<unknown[], FinanceExportEntry>(
        `SELECT t.id AS transactionId, t.occurredAt, t.type, t.category, t.description,
                t.currency, t.sourceType, t.sourceId, e.accountId, a.name AS accountName,
                e.amountCents, e.memo
         FROM finance_transactions t
         JOIN finance_entries e ON e.transactionId=t.id AND e.storeId=t.storeId
         JOIN finance_accounts a ON a.id=e.accountId AND a.storeId=e.storeId
         WHERE t.storeId=? AND t.occurredAt>=? AND t.occurredAt<?
           ${accountFilter}
         ORDER BY t.occurredAt ASC, t.createdAt ASC, e.createdAt ASC`,
      )
      .all(...params);
  },

  accountStatement(storeId: string, accountId: string, limit = 250): FinanceStatementRow[] {
    const rows = getDB()
      .prepare<[string, string], FinanceEntry & { txType: FinanceTransactionType; txCategory: string; txDescription: string; txOccurredAt: string; txCreatedBy: string | null; txMetadataJson: string }>(
        `SELECT e.*, t.type AS txType, t.category AS txCategory, t.description AS txDescription,
                t.occurredAt AS txOccurredAt, t.createdBy AS txCreatedBy, t.metadataJson AS txMetadataJson
         FROM finance_entries e
         JOIN finance_transactions t ON t.id=e.transactionId
         WHERE e.storeId=? AND e.accountId=?
         ORDER BY t.occurredAt ASC, e.createdAt ASC`,
      )
      .all(storeId, accountId);

    let running = 0;
    const statement: FinanceStatementRow[] = rows.map((row) => {
      running += row.amountCents;
      return {
        transaction: {
          id: row.transactionId,
          storeId: row.storeId,
          type: row.txType,
          category: row.txCategory,
          description: row.txDescription,
          amountCents: Math.abs(row.amountCents),
          currency: '',
          occurredAt: row.txOccurredAt,
          createdBy: row.txCreatedBy,
          sourceType: null,
          sourceId: null,
          reversalOfId: null,
          metadataJson: row.txMetadataJson,
          createdAt: row.createdAt,
        },
        entry: {
          id: row.id,
          storeId: row.storeId,
          transactionId: row.transactionId,
          accountId: row.accountId,
          amountCents: row.amountCents,
          memo: row.memo,
          createdAt: row.createdAt,
        },
        runningBalanceCents: running,
      };
    });
    return statement.slice(-Math.min(Math.max(limit, 1), 1000)).reverse();
  },

  dailySeries(storeId: string, days = 30): FinanceDailyPoint[] {
    const count = Math.min(Math.max(days, 2), 120);
    const today = startOfDay(new Date());
    const windowStart = new Date(today);
    windowStart.setDate(windowStart.getDate() - (count - 1));

    const prior = getDB()
      .prepare<[string, string], { balance: number | null }>(
        `SELECT COALESCE(SUM(e.amountCents), 0) AS balance
         FROM finance_entries e
         JOIN finance_transactions t ON t.id=e.transactionId
         WHERE e.storeId=? AND t.occurredAt < ?`,
      )
      .get(storeId, windowStart.toISOString());

    const rows = getDB()
      .prepare<[string, string], { occurredAt: string; type: FinanceTransactionType; amountCents: number }>(
        `SELECT t.occurredAt AS occurredAt, t.type AS type, e.amountCents AS amountCents
         FROM finance_entries e
         JOIN finance_transactions t ON t.id=e.transactionId
         WHERE e.storeId=? AND t.occurredAt >= ?
         ORDER BY t.occurredAt ASC`,
      )
      .all(storeId, windowStart.toISOString());

    const buckets = new Map<string, { inflow: number; outflow: number }>();
    for (let i = 0; i < count; i++) {
      const d = new Date(windowStart);
      d.setDate(d.getDate() + i);
      buckets.set(d.toISOString().slice(0, 10), { inflow: 0, outflow: 0 });
    }
    for (const row of rows) {
      const key = new Date(row.occurredAt).toISOString().slice(0, 10);
      const bucket = buckets.get(key);
      if (!bucket) continue;
      if (row.type !== 'transfer') {
        if (row.amountCents > 0) bucket.inflow += row.amountCents;
        else bucket.outflow += Math.abs(row.amountCents);
      }
    }

    // Transfers move money between accounts but never change total cash, so
    // they are excluded from the inflow/outflow bars and the running total.
    let cursor = Number(prior?.balance ?? 0);
    return [...buckets.entries()].map(([date, bucket]) => {
      cursor += bucket.inflow - bucket.outflow;
      return {
        date,
        label: date.slice(5),
        inflowCents: bucket.inflow,
        outflowCents: bucket.outflow,
        netCents: bucket.inflow - bucket.outflow,
        balanceCents: cursor,
      };
    });
  },

  accountTotals(storeId: string, accountId: string): {
    inCents: number;
    outCents: number;
    entriesCount: number;
  } {
    const row = getDB()
      .prepare<[string, string], { inCents: number | null; outCents: number | null; entriesCount: number }>(
        `SELECT
           COALESCE(SUM(CASE WHEN amountCents > 0 THEN amountCents ELSE 0 END), 0) AS inCents,
           COALESCE(SUM(CASE WHEN amountCents < 0 THEN -amountCents ELSE 0 END), 0) AS outCents,
           COUNT(*) AS entriesCount
         FROM finance_entries WHERE storeId=? AND accountId=?`,
      )
      .get(storeId, accountId);
    return {
      inCents: Number(row?.inCents ?? 0),
      outCents: Number(row?.outCents ?? 0),
      entriesCount: Number(row?.entriesCount ?? 0),
    };
  },

  reversedTransactionIds(storeId: string): Set<string> {
    const rows = getDB()
      .prepare<[string], { reversalOfId: string }>(
        'SELECT reversalOfId FROM finance_transactions WHERE storeId=? AND reversalOfId IS NOT NULL',
      )
      .all(storeId);
    return new Set(rows.map((row) => row.reversalOfId));
  },

  expenseBreakdown(storeId: string, fromISO: string, toISO: string): FinanceExpenseBucket[] {
    return getDB()
      .prepare<[string, string, string], FinanceExpenseBucket>(
        `SELECT COALESCE(o.category, t.category) AS category,
                COALESCE(SUM(CASE WHEN t.type='reversal' THEN -t.amountCents ELSE t.amountCents END), 0) AS cents,
                SUM(CASE WHEN t.type IN ('expense','owner_draw') THEN 1 ELSE 0 END) AS count
         FROM finance_transactions t
         LEFT JOIN finance_transactions o
           ON o.id = t.reversalOfId AND o.storeId = t.storeId
         WHERE t.storeId=? AND t.occurredAt >= ? AND t.occurredAt < ?
           AND (t.type IN ('expense','owner_draw')
                OR (t.type='reversal' AND o.type IN ('expense','owner_draw')))
         GROUP BY COALESCE(o.category, t.category)
         HAVING cents != 0
         ORDER BY cents DESC`,
      )
      .all(storeId, fromISO, toISO);
  },

  reconciliations(storeId: string, accountId?: string, limit = 30): FinanceReconciliation[] {
    const capped = Math.min(Math.max(limit, 1), 100);
    return accountId
      ? getDB()
          .prepare<[string, string, number], FinanceReconciliation>(
            `SELECT * FROM finance_reconciliations
             WHERE storeId=? AND accountId=? ORDER BY createdAt DESC LIMIT ?`,
          )
          .all(storeId, accountId, capped)
      : getDB()
          .prepare<[string, number], FinanceReconciliation>(
            `SELECT * FROM finance_reconciliations
             WHERE storeId=? ORDER BY createdAt DESC LIMIT ?`,
          )
          .all(storeId, capped);
  },

  transactionCount(storeId: string): number {
    return Number(
      getDB()
        .prepare<[string], { count: number }>(
          'SELECT COUNT(*) AS count FROM finance_transactions WHERE storeId=?',
        )
        .get(storeId)?.count ?? 0,
    );
  },

  /** True when sales or refunds exist that the ledger has not posted yet (legacy data). */
  hasUnpostedSales(storeId: string): boolean {
    const count = Number(
      getDB()
        .prepare<[string, string], { count: number }>(
          `SELECT (
             (SELECT COUNT(*) FROM sales s
              WHERE s.storeId=? AND s.deletedAt IS NULL
                AND s.status IN ('completed','partial_refund','refunded')
                AND s.totalCents > 0
                AND NOT EXISTS (
                  SELECT 1 FROM finance_transactions t
                  WHERE t.storeId=s.storeId AND t.type='sale'
                    AND t.sourceType='Sale' AND t.sourceId=s.id
                ))
             +
             (SELECT COUNT(*) FROM refunds r
              JOIN sales s ON s.id=r.saleId
              WHERE r.storeId=? AND s.deletedAt IS NULL
                AND r.totalRefundCents > 0
                AND NOT EXISTS (
                  SELECT 1 FROM finance_transactions t
                  WHERE t.storeId=r.storeId AND t.type='refund'
                    AND t.sourceType='Refund' AND t.sourceId=r.id
                ))
           ) AS count`,
        )
        .get(storeId, storeId)?.count ?? 0,
    );
    return count > 0;
  },

  platformSummary(): FinancePlatformSummary {
    const stores = getDB()
      .prepare<[], { id: string; name: string; currency: string }>(
        'SELECT id, name, currency FROM stores WHERE deletedAt IS NULL ORDER BY name COLLATE NOCASE',
      )
      .all();
    const rows: FinancePlatformRow[] = stores.map((store) => {
      const summary = this.summary(store.id);
      return {
        storeId: store.id,
        storeName: store.name,
        currency: store.currency,
        cashCents: summary.cashCents,
        inventoryCostCents: summary.inventoryCostCents,
        totalFinanceCents: summary.totalFinanceCents,
        payablesCents: summary.payablesCents,
        netFinanceCents: summary.netFinanceCents,
        monthExpenseCents: summary.monthExpenseCents,
        transactionCount: this.transactionCount(store.id),
      };
    });
    return {
      rows,
      cashCents: rows.reduce((total, row) => total + row.cashCents, 0),
      inventoryCostCents: rows.reduce((total, row) => total + row.inventoryCostCents, 0),
      totalFinanceCents: rows.reduce((total, row) => total + row.totalFinanceCents, 0),
      payablesCents: rows.reduce((total, row) => total + row.payablesCents, 0),
      netFinanceCents: rows.reduce((total, row) => total + row.netFinanceCents, 0),
      monthExpenseCents: rows.reduce((total, row) => total + row.monthExpenseCents, 0),
      currencies: [...new Set(rows.map((row) => row.currency))],
    };
  },

  // -------------------------------------------------------------------------
  // Mutations
  // -------------------------------------------------------------------------

  createAccount(input: {
    storeId: string;
    actorId: string;
    name: string;
    kind: FinanceAccountKind;
    provider?: string;
    accountRef?: string;
    note?: string;
    openingBalanceCents?: number;
    paymentMethod?: PaymentMethod | null;
  }): FinanceAccountWithBalance {
    return writeTx((d) => {
      assertFinancePermission(d, input.storeId, input.actorId, Permission.FinanceAccountsManage);
      const opening = input.openingBalanceCents ?? 0;
      if (!Number.isInteger(opening) || opening < 0) throw new Error('Opening balance must be zero or more.');
      if (opening !== 0) {
        assertFinancePermission(d, input.storeId, input.actorId, Permission.FinanceAdjust);
      }
      const name = input.name.trim();
      if (name.length < 2) throw new Error('Give the account a clear name.');
      const duplicate = d
        .prepare<[string, string], { id: string }>(
          `SELECT id FROM finance_accounts
           WHERE storeId=? AND name=? COLLATE NOCASE AND status != 'archived'`,
        )
        .get(input.storeId, name);
      if (duplicate) throw new Error('An active account with that name already exists.');

      const now = nowISO();
      const account: FinanceAccount = {
        id: newId(),
        storeId: input.storeId,
        name,
        kind: input.kind,
        provider: (input.provider ?? '').trim(),
        accountRef: (input.accountRef ?? '').trim(),
        note: (input.note ?? '').trim(),
        status: 'active',
        createdBy: input.actorId,
        createdAt: now,
        updatedAt: now,
      };
      d.prepare(
        `INSERT INTO finance_accounts(id,storeId,name,kind,provider,accountRef,note,status,createdBy,createdAt,updatedAt)
         VALUES(?,?,?,?,?,?,?,?,?,?,?)`,
      ).run(
        account.id,
        account.storeId,
        account.name,
        account.kind,
        account.provider,
        account.accountRef,
        account.note,
        account.status,
        account.createdBy,
        account.createdAt,
        account.updatedAt,
      );

      const outbox: OutboxEntry[] = [
        { op: 'upsert', collection: 'FinanceAccount', docId: account.id, payload: account },
      ];

      if (opening > 0) {
        const posted = postTransactionInTx(d, {
          storeId: input.storeId,
          type: 'opening',
          category: 'opening_balance',
          description: `Opening balance · ${account.name}`,
          amountCents: opening,
          occurredAt: now,
          createdBy: input.actorId,
          metadata: { accountId: account.id },
          entries: [{ accountId: account.id, amountCents: opening, memo: 'Opening balance' }],
        });
        outbox.push(...posted.outbox);
      }

      let mapping: FinancePaymentAccount | null = null;
      if (input.paymentMethod) {
        const existing = d
          .prepare<[string, string], FinancePaymentAccount>(
            'SELECT * FROM finance_payment_accounts WHERE storeId=? AND method=?',
          )
          .get(input.storeId, input.paymentMethod);
        mapping = {
          id: existing?.id ?? newId(),
          storeId: input.storeId,
          method: input.paymentMethod,
          accountId: account.id,
          updatedBy: input.actorId,
          updatedAt: now,
        };
        if (existing) {
          d.prepare(
            'UPDATE finance_payment_accounts SET accountId=?, updatedBy=?, updatedAt=? WHERE id=?',
          ).run(mapping.accountId, mapping.updatedBy, mapping.updatedAt, mapping.id);
        } else {
          d.prepare(
            `INSERT INTO finance_payment_accounts(id,storeId,method,accountId,updatedBy,updatedAt)
             VALUES(?,?,?,?,?,?)`,
          ).run(mapping.id, mapping.storeId, mapping.method, mapping.accountId, mapping.updatedBy, mapping.updatedAt);
        }
        outbox.push({
          op: 'upsert',
          collection: 'FinancePaymentAccount',
          docId: mapping.id,
          payload: mapping,
        });
      }

      const audit = recordFinanceAuditInTx(d, {
        storeId: input.storeId,
        actorId: input.actorId,
        action: 'finance.account_create',
        entityType: 'FinanceAccount',
        entityId: account.id,
        metadata: {
          name: account.name,
          kind: account.kind,
          openingBalanceCents: opening,
          paymentMethod: input.paymentMethod ?? null,
        },
      });
      outbox.push(audit.outbox);

      return {
        result: { ...account, balanceCents: opening },
        outbox,
      };
    });
  },

  updateAccount(input: {
    storeId: string;
    actorId: string;
    accountId: string;
    name: string;
    kind: FinanceAccountKind;
    provider?: string;
    accountRef?: string;
    note?: string;
  }): FinanceAccount {
    return writeTx((d) => {
      assertFinancePermission(d, input.storeId, input.actorId, Permission.FinanceAccountsManage);
      const current = d
        .prepare<[string, string], FinanceAccount>(
          'SELECT * FROM finance_accounts WHERE storeId=? AND id=?',
        )
        .get(input.storeId, input.accountId);
      if (!current) throw new Error('Account not found.');
      const name = input.name.trim();
      if (name.length < 2) throw new Error('Give the account a clear name.');
      const duplicate = d
        .prepare<[string, string, string], { id: string }>(
          `SELECT id FROM finance_accounts
           WHERE storeId=? AND name=? COLLATE NOCASE AND status != 'archived' AND id != ?`,
        )
        .get(input.storeId, name, input.accountId);
      if (duplicate) throw new Error('An active account with that name already exists.');
      const next: FinanceAccount = {
        ...current,
        name,
        kind: input.kind,
        provider: (input.provider ?? '').trim(),
        accountRef: (input.accountRef ?? '').trim(),
        note: (input.note ?? '').trim(),
        updatedAt: nowISO(),
      };
      d.prepare(
        `UPDATE finance_accounts
         SET name=?, kind=?, provider=?, accountRef=?, note=?, updatedAt=? WHERE id=?`,
      ).run(next.name, next.kind, next.provider, next.accountRef, next.note, next.updatedAt, next.id);
      const audit = recordFinanceAuditInTx(d, {
        storeId: input.storeId,
        actorId: input.actorId,
        action: 'finance.account_update',
        entityType: 'FinanceAccount',
        entityId: next.id,
        metadata: {
          before: { name: current.name, kind: current.kind },
          after: { name: next.name, kind: next.kind },
        },
      });
      return {
        result: next,
        outbox: [
          { op: 'upsert', collection: 'FinanceAccount', docId: next.id, payload: next },
          audit.outbox,
        ],
      };
    });
  },

  archiveAccount(input: { storeId: string; actorId: string; accountId: string }): void {
    writeTx((d) => {
      assertFinancePermission(d, input.storeId, input.actorId, Permission.FinanceAccountsManage);
      const account = d
        .prepare<[string, string], FinanceAccount>(
          'SELECT * FROM finance_accounts WHERE storeId=? AND id=?',
        )
        .get(input.storeId, input.accountId);
      if (!account) throw new Error('Account not found.');
      if (account.status === 'archived') throw new Error('This account is already archived.');
      const balance = Number(
        d.prepare<[string, string], { balance: number | null }>(
          'SELECT COALESCE(SUM(amountCents), 0) AS balance FROM finance_entries WHERE storeId=? AND accountId=?',
        ).get(input.storeId, input.accountId)?.balance ?? 0,
      );
      if (balance !== 0) {
        throw new Error('Move the remaining balance to another account before archiving.');
      }
      const mapped = d
        .prepare<[string, string], { method: string }>(
          'SELECT method FROM finance_payment_accounts WHERE storeId=? AND accountId=?',
        )
        .all(input.storeId, input.accountId);
      if (mapped.length > 0) {
        throw new Error(`Re-route these payment methods before archiving: ${mapped.map((m) => m.method).join(', ')}.`);
      }
      const now = nowISO();
      d.prepare("UPDATE finance_accounts SET status='archived', updatedAt=? WHERE id=?").run(now, account.id);
      const next: FinanceAccount = { ...account, status: 'archived', updatedAt: now };
      const audit = recordFinanceAuditInTx(d, {
        storeId: input.storeId,
        actorId: input.actorId,
        action: 'finance.account_archive',
        entityType: 'FinanceAccount',
        entityId: account.id,
        metadata: { name: account.name, kind: account.kind },
      });
      return {
        result: undefined,
        outbox: [
          { op: 'upsert', collection: 'FinanceAccount', docId: account.id, payload: next },
          audit.outbox,
        ],
      };
    });
  },

  setPaymentMapping(input: {
    storeId: string;
    actorId: string;
    method: PaymentMethod;
    accountId: string;
  }): FinancePaymentAccount {
    return writeTx((d) => {
      assertFinancePermission(d, input.storeId, input.actorId, Permission.FinanceAccountsManage);
      const account = d
        .prepare<[string, string], FinanceAccount>(
          "SELECT * FROM finance_accounts WHERE storeId=? AND id=? AND status='active'",
        )
        .get(input.storeId, input.accountId);
      if (!account) throw new Error('Choose an active account from this store.');
      const existing = d
        .prepare<[string, string], FinancePaymentAccount>(
          'SELECT * FROM finance_payment_accounts WHERE storeId=? AND method=?',
        )
        .get(input.storeId, input.method);
      const now = nowISO();
      const mapping: FinancePaymentAccount = {
        id: existing?.id ?? newId(),
        storeId: input.storeId,
        method: input.method,
        accountId: input.accountId,
        updatedBy: input.actorId,
        updatedAt: now,
      };
      if (existing) {
        d.prepare(
          'UPDATE finance_payment_accounts SET accountId=?, updatedBy=?, updatedAt=? WHERE id=?',
        ).run(mapping.accountId, mapping.updatedBy, mapping.updatedAt, mapping.id);
      } else {
        d.prepare(
          `INSERT INTO finance_payment_accounts(id,storeId,method,accountId,updatedBy,updatedAt)
           VALUES(?,?,?,?,?,?)`,
        ).run(mapping.id, mapping.storeId, mapping.method, mapping.accountId, mapping.updatedBy, mapping.updatedAt);
      }
      const audit = recordFinanceAuditInTx(d, {
        storeId: input.storeId,
        actorId: input.actorId,
        action: 'finance.payment_map',
        entityType: 'FinancePaymentAccount',
        entityId: mapping.id,
        metadata: {
          method: input.method,
          fromAccountId: existing?.accountId ?? null,
          toAccountId: account.id,
          accountName: account.name,
        },
      });
      return {
        result: mapping,
        outbox: [
          {
            op: 'upsert',
            collection: 'FinancePaymentAccount',
            docId: mapping.id,
            payload: mapping,
          },
          audit.outbox,
        ],
      };
    });
  },

  recordExpense(input: {
    storeId: string;
    actorId: string;
    accountId: string;
    amountCents: number;
    category: string;
    description: string;
    occurredAt?: string;
    restockLines?: RestockLineInput[];
  }): FinanceTransaction {
    return writeTx((d) => {
      assertFinancePermission(d, input.storeId, input.actorId, Permission.FinanceTransactionWrite);
      const restockLines = input.restockLines ?? [];
      if (restockLines.length > 0) {
        assertFinancePermission(d, input.storeId, input.actorId, Permission.StockAdjust);
        if (input.category !== 'restock') {
          throw new Error('Only a stock-restocking expense can add inventory.');
        }
      }
      if (!Number.isInteger(input.amountCents) || input.amountCents <= 0) {
        throw new Error('Enter an amount greater than zero.');
      }
      const account = d
        .prepare<[string, string], FinanceAccount>(
          'SELECT * FROM finance_accounts WHERE storeId=? AND id=?',
        )
        .get(input.storeId, input.accountId);
      if (!account) throw new Error('Account not found in this store.');
      if (account.status === 'archived') throw new Error('Cannot spend from an archived account.');

      const description = input.description.trim();
      if (description.length < 2) throw new Error('Add a short description for the expense.');
      const occurredAt = input.occurredAt ?? nowISO();
      if (Number.isNaN(new Date(occurredAt).getTime())) throw new Error('Invalid date.');

      const outbox: OutboxEntry[] = [];
      let restockTotal = 0;
      let restockQty = 0;
      const restockMeta: Array<{ productId: string; name: string; qty: number; unitCostCents: number }> = [];

      if (restockLines.length > 0) {
        const now = nowISO();
        const seen = new Set<string>();
        for (const line of restockLines) {
          if (!line.productId || seen.has(line.productId)) {
            throw new Error('Each product can appear only once in a restock.');
          }
          seen.add(line.productId);
          if (!Number.isInteger(line.qty) || line.qty <= 0) {
            throw new Error('Restock quantities must be positive whole units.');
          }
          if (!Number.isInteger(line.unitCostCents) || line.unitCostCents < 0) {
            throw new Error('Restock unit costs must be zero or more.');
          }
          const product = d
            .prepare<[string, string], Product>(
              'SELECT * FROM products WHERE storeId=? AND id=? AND deletedAt IS NULL',
            )
            .get(input.storeId, line.productId);
          if (!product) throw new Error('A restock product was not found in this store.');
          if (product.trackStock !== 1) throw new Error(`"${product.name}" does not track stock.`);

          const nextQty = product.stockQty + line.qty;
          const nextCost =
            nextQty > 0
              ? Math.round(
                  (product.stockQty * product.costCents + line.qty * line.unitCostCents) / nextQty,
                )
              : product.costCents;
          const nextProduct: Product = {
            ...product,
            stockQty: nextQty,
            costCents: nextCost,
            updatedAt: now,
          };
          d.prepare('UPDATE products SET stockQty=?, costCents=?, updatedAt=? WHERE id=?').run(
            nextProduct.stockQty,
            nextProduct.costCents,
            nextProduct.updatedAt,
            nextProduct.id,
          );
          const inventoryAudit: InventoryAudit = {
            id: newId(),
            storeId: input.storeId,
            productId: product.id,
            actorId: input.actorId,
            delta: line.qty,
            beforeQty: product.stockQty,
            afterQty: nextQty,
            reason: `Restock via finance: ${description}`.slice(0, 240),
            createdAt: now,
          };
          d.prepare(
            `INSERT INTO inventory_audit(id,storeId,productId,actorId,delta,beforeQty,afterQty,reason,createdAt)
             VALUES(?,?,?,?,?,?,?,?,?)`,
          ).run(
            inventoryAudit.id,
            inventoryAudit.storeId,
            inventoryAudit.productId,
            inventoryAudit.actorId,
            inventoryAudit.delta,
            inventoryAudit.beforeQty,
            inventoryAudit.afterQty,
            inventoryAudit.reason,
            inventoryAudit.createdAt,
          );
          outbox.push(
            { op: 'upsert', collection: 'Product', docId: nextProduct.id, payload: nextProduct },
            { op: 'upsert', collection: 'InventoryAudit', docId: inventoryAudit.id, payload: inventoryAudit },
          );
          restockTotal += line.qty * line.unitCostCents;
          restockQty += line.qty;
          restockMeta.push({
            productId: product.id,
            name: product.name,
            qty: line.qty,
            unitCostCents: line.unitCostCents,
          });
        }
        if (input.amountCents !== restockTotal) {
          throw new Error(
            `Restock total is ${restockTotal} cents; the money-out amount must match exactly.`,
          );
        }
      }

      const type: FinanceTransactionType =
        input.category === 'owner_withdrawal' ? 'owner_draw' : 'expense';
      const posted = postTransactionInTx(d, {
        storeId: input.storeId,
        type,
        category: input.category,
        description,
        amountCents: input.amountCents,
        occurredAt,
        createdBy: input.actorId,
        metadata: {
          accountId: account.id,
          accountName: account.name,
          restock: restockMeta,
          restockQty,
        },
        entries: [
          {
            accountId: account.id,
            amountCents: -input.amountCents,
            memo: description,
          },
        ],
      });

      const audit = recordFinanceAuditInTx(d, {
        storeId: input.storeId,
        actorId: input.actorId,
        action: restockLines.length > 0 ? 'finance.stock_purchase' : 'finance.expense',
        entityType: 'FinanceTransaction',
        entityId: posted.transaction.id,
        metadata: {
          accountId: account.id,
          accountName: account.name,
          category: input.category,
          amountCents: input.amountCents,
          restockQty,
        },
      });

      return {
        result: posted.transaction,
        outbox: [...outbox, ...posted.outbox, audit.outbox],
      };
    });
  },

  recordMoneyIn(input: {
    storeId: string;
    actorId: string;
    accountId: string;
    amountCents: number;
    category: string;
    description: string;
    occurredAt?: string;
  }): FinanceTransaction {
    return writeTx((d) => {
      assertFinancePermission(d, input.storeId, input.actorId, Permission.FinanceTransactionWrite);
      if (!Number.isInteger(input.amountCents) || input.amountCents <= 0) {
        throw new Error('Enter an amount greater than zero.');
      }
      const account = d
        .prepare<[string, string], FinanceAccount>(
          'SELECT * FROM finance_accounts WHERE storeId=? AND id=?',
        )
        .get(input.storeId, input.accountId);
      if (!account) throw new Error('Account not found in this store.');
      if (account.status === 'archived') throw new Error('Cannot deposit into an archived account.');
      const description = input.description.trim();
      if (description.length < 2) throw new Error('Add a short description for this deposit.');
      const occurredAt = input.occurredAt ?? nowISO();
      if (Number.isNaN(new Date(occurredAt).getTime())) throw new Error('Invalid date.');

      const posted = postTransactionInTx(d, {
        storeId: input.storeId,
        type: 'capital',
        category: input.category,
        description,
        amountCents: input.amountCents,
        occurredAt,
        createdBy: input.actorId,
        metadata: { accountId: account.id, accountName: account.name },
        entries: [{ accountId: account.id, amountCents: input.amountCents, memo: description }],
      });
      const audit = recordFinanceAuditInTx(d, {
        storeId: input.storeId,
        actorId: input.actorId,
        action: 'finance.money_in',
        entityType: 'FinanceTransaction',
        entityId: posted.transaction.id,
        metadata: {
          accountId: account.id,
          accountName: account.name,
          category: input.category,
          amountCents: input.amountCents,
        },
      });
      return { result: posted.transaction, outbox: [...posted.outbox, audit.outbox] };
    });
  },

  recordTransfer(input: {
    storeId: string;
    actorId: string;
    fromAccountId: string;
    toAccountId: string;
    amountCents: number;
    description: string;
    occurredAt?: string;
  }): FinanceTransaction {
    return writeTx((d) => {
      assertFinancePermission(d, input.storeId, input.actorId, Permission.FinanceTransfer);
      if (input.fromAccountId === input.toAccountId) {
        throw new Error('Choose two different accounts for a transfer.');
      }
      if (!Number.isInteger(input.amountCents) || input.amountCents <= 0) {
        throw new Error('Enter a transfer amount greater than zero.');
      }
      const accountStmt = d.prepare<[string, string], FinanceAccount>(
        'SELECT * FROM finance_accounts WHERE storeId=? AND id=?',
      );
      const from = accountStmt.get(input.storeId, input.fromAccountId);
      const to = accountStmt.get(input.storeId, input.toAccountId);
      if (!from || !to) throw new Error('Both transfer accounts must belong to this store.');
      if (from.status === 'archived' || to.status === 'archived') {
        throw new Error('Cannot transfer to or from an archived account.');
      }
      const description = input.description.trim() || `Transfer ${from.name} → ${to.name}`;
      const occurredAt = input.occurredAt ?? nowISO();
      if (Number.isNaN(new Date(occurredAt).getTime())) throw new Error('Invalid date.');

      const posted = postTransactionInTx(d, {
        storeId: input.storeId,
        type: 'transfer',
        category: 'transfer',
        description,
        amountCents: input.amountCents,
        occurredAt,
        createdBy: input.actorId,
        metadata: {
          fromAccountId: from.id,
          fromAccountName: from.name,
          toAccountId: to.id,
          toAccountName: to.name,
        },
        entries: [
          { accountId: from.id, amountCents: -input.amountCents, memo: `To ${to.name}` },
          { accountId: to.id, amountCents: input.amountCents, memo: `From ${from.name}` },
        ],
      });
      const audit = recordFinanceAuditInTx(d, {
        storeId: input.storeId,
        actorId: input.actorId,
        action: 'finance.transfer',
        entityType: 'FinanceTransaction',
        entityId: posted.transaction.id,
        metadata: {
          fromAccountId: from.id,
          fromAccountName: from.name,
          toAccountId: to.id,
          toAccountName: to.name,
          amountCents: input.amountCents,
        },
      });
      return { result: posted.transaction, outbox: [...posted.outbox, audit.outbox] };
    });
  },

  recordAdjustment(input: {
    storeId: string;
    actorId: string;
    accountId: string;
    deltaCents: number;
    description: string;
  }): FinanceTransaction {
    return writeTx((d) => {
      assertFinancePermission(d, input.storeId, input.actorId, Permission.FinanceAdjust);
      if (!Number.isInteger(input.deltaCents) || input.deltaCents === 0) {
        throw new Error('Enter a non-zero adjustment.');
      }
      const account = d
        .prepare<[string, string], FinanceAccount>(
          'SELECT * FROM finance_accounts WHERE storeId=? AND id=?',
        )
        .get(input.storeId, input.accountId);
      if (!account) throw new Error('Account not found in this store.');
      const description = input.description.trim();
      if (description.length < 4) throw new Error('Explain why this correction is needed.');
      const posted = postTransactionInTx(d, {
        storeId: input.storeId,
        type: 'adjustment',
        category: 'correction',
        description,
        amountCents: Math.abs(input.deltaCents),
        occurredAt: nowISO(),
        createdBy: input.actorId,
        metadata: {
          accountId: account.id,
          accountName: account.name,
          deltaCents: input.deltaCents,
        },
        entries: [{ accountId: account.id, amountCents: input.deltaCents, memo: description }],
      });
      const audit = recordFinanceAuditInTx(d, {
        storeId: input.storeId,
        actorId: input.actorId,
        action: 'finance.adjustment',
        entityType: 'FinanceTransaction',
        entityId: posted.transaction.id,
        metadata: { accountId: account.id, deltaCents: input.deltaCents, description },
      });
      return { result: posted.transaction, outbox: [...posted.outbox, audit.outbox] };
    });
  },

  reconcileAccount(input: {
    storeId: string;
    actorId: string;
    accountId: string;
    countedCents: number;
    note?: string;
  }): FinanceReconciliation {
    return writeTx((d) => {
      assertFinancePermission(d, input.storeId, input.actorId, Permission.FinanceReconcile);
      if (!Number.isInteger(input.countedCents) || input.countedCents < 0) {
        throw new Error('Counted balance must be zero or more.');
      }
      const account = d
        .prepare<[string, string], FinanceAccount>(
          'SELECT * FROM finance_accounts WHERE storeId=? AND id=?',
        )
        .get(input.storeId, input.accountId);
      if (!account) throw new Error('Account not found in this store.');
      const expectedCents = Number(
        d.prepare<[string, string], { balance: number | null }>(
          'SELECT COALESCE(SUM(amountCents), 0) AS balance FROM finance_entries WHERE storeId=? AND accountId=?',
        ).get(input.storeId, input.accountId)?.balance ?? 0,
      );
      const varianceCents = input.countedCents - expectedCents;
      const note = (input.note ?? '').trim();
      const roles = actorRolesInTx(d, input.storeId, input.actorId) ?? [];
      const canAdjust = can(roles, Permission.FinanceAdjust);
      const outbox: OutboxEntry[] = [];
      let adjustmentTransactionId: string | null = null;

      if (varianceCents !== 0 && canAdjust) {
        const posted = postTransactionInTx(d, {
          storeId: input.storeId,
          type: 'reconciliation',
          category: 'reconciliation',
          description: `Reconciliation adjustment · ${account.name}`,
          amountCents: Math.abs(varianceCents),
          occurredAt: nowISO(),
          createdBy: input.actorId,
          metadata: {
            accountId: account.id,
            expectedCents,
            countedCents: input.countedCents,
            varianceCents,
          },
          entries: [
            {
              accountId: account.id,
              amountCents: varianceCents,
              memo: 'Physical count variance',
            },
          ],
        });
        adjustmentTransactionId = posted.transaction.id;
        outbox.push(...posted.outbox);
      }

      const reconciliation: FinanceReconciliation = {
        id: newId(),
        storeId: input.storeId,
        accountId: account.id,
        countedCents: input.countedCents,
        expectedCents,
        varianceCents,
        note,
        status:
          varianceCents === 0 ? 'matched' : adjustmentTransactionId ? 'adjusted' : 'discrepancy',
        adjustmentTransactionId,
        reconciledBy: input.actorId,
        createdAt: nowISO(),
      };
      d.prepare(
        `INSERT INTO finance_reconciliations(id,storeId,accountId,countedCents,expectedCents,varianceCents,note,status,adjustmentTransactionId,reconciledBy,createdAt)
         VALUES(?,?,?,?,?,?,?,?,?,?,?)`,
      ).run(
        reconciliation.id,
        reconciliation.storeId,
        reconciliation.accountId,
        reconciliation.countedCents,
        reconciliation.expectedCents,
        reconciliation.varianceCents,
        reconciliation.note,
        reconciliation.status,
        reconciliation.adjustmentTransactionId,
        reconciliation.reconciledBy,
        reconciliation.createdAt,
      );
      outbox.push({
        op: 'upsert',
        collection: 'FinanceReconciliation',
        docId: reconciliation.id,
        payload: reconciliation,
      });
      const audit = recordFinanceAuditInTx(d, {
        storeId: input.storeId,
        actorId: input.actorId,
        action: 'finance.reconcile',
        entityType: 'FinanceReconciliation',
        entityId: reconciliation.id,
        metadata: {
          accountId: account.id,
          accountName: account.name,
          expectedCents,
          countedCents: input.countedCents,
          varianceCents,
          adjustmentPosted: !!adjustmentTransactionId,
        },
      });
      outbox.push(audit.outbox);
      return { result: reconciliation, outbox };
    });
  },

  /**
   * Reverse a manual transaction (expense, transfer, money-in, adjustment).
   * Sale/refund transactions must be corrected through the sales flow so stock
   * and money stay consistent.
   */
  reverseTransaction(input: {
    storeId: string;
    actorId: string;
    transactionId: string;
    reason: string;
  }): FinanceTransaction {
    return writeTx((d) => {
      assertFinancePermission(d, input.storeId, input.actorId, Permission.FinanceAdjust);
      const original = d
        .prepare<[string, string], FinanceTransaction>(
          'SELECT * FROM finance_transactions WHERE storeId=? AND id=?',
        )
        .get(input.storeId, input.transactionId);
      if (!original) throw new Error('Transaction not found.');
      if (['sale', 'refund', 'sale_purge', 'reversal'].includes(original.type)) {
        throw new Error('This transaction is corrected through its sales workflow, not a manual reversal.');
      }
      const already = d
        .prepare<[string, string], { id: string }>(
          'SELECT id FROM finance_transactions WHERE storeId=? AND reversalOfId=?',
        )
        .get(input.storeId, original.id);
      if (already) throw new Error('This transaction has already been reversed.');
      const reason = input.reason.trim();
      if (reason.length < 4) throw new Error('Explain why this transaction is being reversed.');
      const entries = d
        .prepare<[string], FinanceEntry>('SELECT * FROM finance_entries WHERE transactionId=?')
        .all(original.id);
      if (entries.length === 0) throw new Error('Transaction has no ledger lines to reverse.');
      const posted = postTransactionInTx(d, {
        storeId: input.storeId,
        type: 'reversal',
        category: 'reversal',
        description: `Reversal · ${original.description}`,
        amountCents: original.amountCents,
        occurredAt: nowISO(),
        createdBy: input.actorId,
        reversalOfId: original.id,
        metadata: { reversedTransactionId: original.id, reason },
        entries: entries.map((entry) => ({
          accountId: entry.accountId,
          amountCents: -entry.amountCents,
          memo: `Reversal: ${reason}`,
        })),
      });
      const audit = recordFinanceAuditInTx(d, {
        storeId: input.storeId,
        actorId: input.actorId,
        action: 'finance.reversal',
        entityType: 'FinanceTransaction',
        entityId: posted.transaction.id,
        metadata: { reversedTransactionId: original.id, reason },
      });
      return { result: posted.transaction, outbox: [...posted.outbox, audit.outbox] };
    });
  },

  /**
   * Post historical sales/refunds that predate the finance module. Idempotent:
   * existing source postings are skipped. Root-only (FinanceAdjust).
   */
  backfillSales(input: { storeId: string; actorId: string }): { sales: number; refunds: number } {
    return writeTx((d) => {
      assertFinancePermission(d, input.storeId, input.actorId, Permission.FinanceAdjust);
      const outbox: OutboxEntry[] = ensureFinanceDefaultsInTx(d, input.storeId);
      const sales = d
        .prepare<[string], Sale>(
          `SELECT * FROM sales
           WHERE storeId=? AND deletedAt IS NULL
             AND status IN ('completed','partial_refund','refunded')
           ORDER BY createdAt ASC`,
        )
        .all(input.storeId);
      let saleCount = 0;
      for (const sale of sales) {
        const posted = postSaleInTx(d, sale);
        if (posted.length > 0) saleCount += 1;
        outbox.push(...posted);
      }
      const refunds = d
        .prepare<[string], Refund & { salePaymentMethod: PaymentMethod; saleReceipt: string }>(
          `SELECT r.*, s.paymentMethod AS salePaymentMethod, s.receiptNumber AS saleReceipt
           FROM refunds r
           JOIN sales s ON s.id=r.saleId
           WHERE r.storeId=? AND s.deletedAt IS NULL
           ORDER BY r.createdAt ASC`,
        )
        .all(input.storeId);
      let refundCount = 0;
      for (const refund of refunds) {
        const sale: Sale = {
          id: refund.saleId,
          storeId: refund.storeId,
          customerId: null,
          cashierId: refund.cashierId,
          subtotalCents: 0,
          discountCents: 0,
          totalCents: 0,
          paymentMethod: refund.salePaymentMethod,
          receiptNumber: refund.saleReceipt,
          status: 'completed',
          note: '',
          idempotencyKey: null,
          createdAt: refund.createdAt,
          updatedAt: refund.createdAt,
          deletedAt: null,
          purgedAt: null,
          purgedBy: null,
          purgeReason: null,
        };
        const posted = postRefundInTx(d, refund, sale);
        if (posted.length > 0) refundCount += 1;
        outbox.push(...posted);
      }
      const audit = recordFinanceAuditInTx(d, {
        storeId: input.storeId,
        actorId: input.actorId,
        action: 'finance.backfill',
        entityType: 'Store',
        entityId: input.storeId,
        metadata: { salesPosted: saleCount, refundsPosted: refundCount },
      });
      outbox.push(audit.outbox);
      return { result: { sales: saleCount, refunds: refundCount }, outbox };
    });
  },
};
