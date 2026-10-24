/**
 * Isolated smoke test for the finance / treasury ledger.
 *
 * Covers the money-flow invariants that matter for audits:
 *  - checkout, refund, and purge postings (and net to zero for a voided sale)
 *  - expenses, owner draws, money in, transfers, opening balances
 *  - restock expenses that atomically update stock + weighted-average cost
 *  - append-only journal triggers and reconciliation variances
 *  - RBAC rejection for staff without finance permissions
 *  - tenant isolation and root-only platform consolidation
 *  - idempotent backfill of historical sales
 */
import fs from 'node:fs';
import path from 'node:path';

const dbPath = path.resolve(process.cwd(), './data/finance-test.db');
process.env.SQLITE_PATH = dbPath;
process.env.SESSION_PASSWORD = process.env.SESSION_PASSWORD ?? '12345678901234567890123456789012';
for (const suffix of ['', '-wal', '-shm']) {
  try { fs.unlinkSync(dbPath + suffix); } catch { /* already absent */ }
}

import { closeDB, getDB } from '../src/lib/db/sqlite';
import { usersRepo } from '../src/lib/db/repositories/users.repo';
import { storesRepo } from '../src/lib/db/repositories/stores.repo';
import { membershipsRepo } from '../src/lib/db/repositories/memberships.repo';
import { productsRepo } from '../src/lib/db/repositories/products.repo';
import { salesRepo } from '../src/lib/db/repositories/sales.repo';
import { financeRepo } from '../src/lib/db/repositories/finance.repo';
import { can, Permission } from '../src/lib/rbac';
import { newId } from '../src/lib/ids';
import { nowISO } from '../src/lib/types';

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

function expectThrow(fn: () => unknown, message: string): void {
  let threw = false;
  try {
    fn();
  } catch {
    threw = true;
  }
  assert(threw, message);
}

function financeTxIds(storeId: string, sourceType: string, sourceId: string): string[] {
  return (
    getDB()
      .prepare<[string, string, string], { id: string }>(
        `SELECT id FROM finance_transactions
         WHERE storeId=? AND sourceType=? AND sourceId=?`,
      )
      .all(storeId, sourceType, sourceId) as Array<{ id: string }>
  ).map((row) => row.id);
}

function ledgerNet(storeId: string, transactionIds: string[]): number {
  if (transactionIds.length === 0) return 0;
  const placeholders = transactionIds.map(() => '?').join(',');
  const row = getDB()
    .prepare<unknown[], { total: number | null }>(
      `SELECT COALESCE(SUM(amountCents), 0) AS total
       FROM finance_entries WHERE storeId=? AND transactionId IN (${placeholders})`,
    )
    .get(storeId, ...transactionIds);
  return Number(row?.total ?? 0);
}

async function main() {
  getDB();
  try {
    // --- RBAC matrix ------------------------------------------------------
    assert(can(['ROOT_ADMIN'], Permission.FinanceRead), 'root must read finance');
    assert(can(['ROOT_ADMIN'], Permission.FinanceAdjust), 'root must correct the ledger');
    assert(can(['ROOT_ADMIN'], Permission.FinancePlatformRead), 'root must see the platform view');
    assert(can(['MANAGER'], Permission.FinanceRead), 'managers must read finance');
    assert(can(['MANAGER'], Permission.FinanceAccountsManage), 'managers manage accounts');
    assert(can(['MANAGER'], Permission.FinanceTransactionWrite), 'managers record expenses');
    assert(can(['MANAGER'], Permission.FinanceTransfer), 'managers transfer money');
    assert(can(['MANAGER'], Permission.FinanceReconcile), 'managers reconcile cash');
    assert(!can(['MANAGER'], Permission.FinanceAdjust), 'managers must not post corrections');
    assert(!can(['MANAGER'], Permission.FinancePlatformRead), 'managers must not see all stores');
    for (const role of ['INVENTORY', 'SALES_AGENT', 'VIEWER'] as const) {
      assert(!can([role], Permission.FinanceRead), `${role} must not read finance`);
    }

    // --- Fixtures ---------------------------------------------------------
    const root = await usersRepo.create({ email: 'finance-root@example.com', name: 'Root', password: 'TestPass!123', isRoot: true });
    const manager = await usersRepo.create({ email: 'finance-manager@example.com', name: 'Manager', password: 'TestPass!123' });
    const agent = await usersRepo.create({ email: 'finance-agent@example.com', name: 'Agent', password: 'TestPass!123' });
    const store = storesRepo.create({ slug: 'finance-test', name: 'Finance Test' });
    membershipsRepo.upsert(manager.id, store.id, 'MANAGER');
    membershipsRepo.upsert(agent.id, store.id, 'SALES_AGENT');

    const product = productsRepo.create(store.id, {
      sku: 'FIN-1', name: 'Ledger Widget', costCents: 100, sellCents: 250, stockQty: 10,
    });

    // --- Checkout posts the cash movement in the same transaction ---------
    const checkout = salesRepo.checkout({
      storeId: store.id,
      cashierId: agent.id,
      customerId: null,
      lines: [{ productId: product.id, qty: 3 }],
      paymentMethod: 'cash',
    });
    assert(checkout.sale.totalCents === 750, 'checkout total should be 750 cents');

    const accounts = financeRepo.listAccounts(store.id);
    assert(accounts.length === 3, 'first checkout should provision three default accounts');
    const cash = accounts.find((account) => account.kind === 'cash');
    const bank = accounts.find((account) => account.kind === 'bank');
    const mobile = accounts.find((account) => account.kind === 'mobile');
    assert(cash && bank && mobile, 'cash, bank, and mobile accounts should exist');
    assert(cash.balanceCents === 750, 'cash sale should credit the cash account');
    const cashMapping = financeRepo.mappings(store.id).find((mapping) => mapping.method === 'cash');
    assert(cashMapping?.accountId === cash.id, 'cash payments should route to the cash account');
    assert(productsRepo.byId(store.id, product.id)?.stockQty === 7, 'checkout should decrement stock');

    const salePostings = financeRepo.recentTransactions(store.id).filter((tx) => tx.type === 'sale');
    assert(salePostings.length === 1, 'checkout should post exactly one sale transaction');
    assert(salePostings[0]?.sourceType === 'Sale' && salePostings[0]?.sourceId === checkout.sale.id, 'sale posting should reference its sale');
    assert(salePostings[0]?.entries[0]?.accountId === cash.id, 'sale posting should land on the mapped account');

    // Provisioning must be idempotent.
    financeRepo.ensureDefaults(store.id);
    assert(financeRepo.listAccounts(store.id).length === 3, 'default provisioning must not duplicate accounts');

    // --- Expense + reversal ----------------------------------------------
    const rent = financeRepo.recordExpense({
      storeId: store.id,
      actorId: manager.id,
      accountId: cash.id,
      amountCents: 100,
      category: 'rent',
      description: 'Monthly rent',
    });
    assert(rent.type === 'expense', 'rent should be an expense');
    assert(financeRepo.balance(store.id, cash.id) === 650, 'expense should debit cash');

    const reversal = financeRepo.reverseTransaction({
      storeId: store.id,
      actorId: root.id,
      transactionId: rent.id,
      reason: 'Rent was paid twice',
    });
    assert(reversal.type === 'reversal' && reversal.reversalOfId === rent.id, 'reversal should point at the original');
    assert(financeRepo.balance(store.id, cash.id) === 750, 'reversal should restore the cash balance');
    expectThrow(
      () => financeRepo.reverseTransaction({
        storeId: store.id,
        actorId: root.id,
        transactionId: rent.id,
        reason: 'Trying again',
      }),
      'a transaction must not be reversed twice',
    );

    // --- Money in + transfer (total cash invariant) -----------------------
    financeRepo.recordMoneyIn({
      storeId: store.id,
      actorId: manager.id,
      accountId: cash.id,
      amountCents: 200,
      category: 'capital',
      description: 'Owner top-up',
    });
    assert(financeRepo.balance(store.id, cash.id) === 950, 'money in should credit cash');

    const cashBeforeTransfer = financeRepo.summary(store.id).cashCents;
    financeRepo.recordTransfer({
      storeId: store.id,
      actorId: manager.id,
      fromAccountId: cash.id,
      toAccountId: bank.id,
      amountCents: 300,
      description: 'Bank deposit',
    });
    assert(financeRepo.balance(store.id, cash.id) === 650, 'transfer should debit the source');
    assert(financeRepo.balance(store.id, bank.id) === 300, 'transfer should credit the destination');
    assert(financeRepo.summary(store.id).cashCents === cashBeforeTransfer, 'a transfer must not change total cash');

    // --- Restock expense updates stock and weighted-average cost ----------
    const restock = financeRepo.recordExpense({
      storeId: store.id,
      actorId: manager.id,
      accountId: cash.id,
      amountCents: 300,
      category: 'restock',
      description: 'Restocked two widgets',
      restockLines: [{ productId: product.id, qty: 2, unitCostCents: 150 }],
    });
    assert(restock.type === 'expense' && restock.category === 'restock', 'restock should post as an expense');
    assert(financeRepo.balance(store.id, cash.id) === 350, 'restock should debit cash');
    const restocked = productsRepo.byId(store.id, product.id);
    assert(restocked?.stockQty === 9, 'restock should add inventory');
    assert(restocked?.costCents === 111, 'restock should recompute weighted-average cost');
    const inventoryAudit = productsRepo.inventoryAudit(store.id, product.id);
    assert(inventoryAudit.length === 1, 'restock should write one inventory audit row');
    assert(inventoryAudit[0]?.delta === 2 && inventoryAudit[0]?.afterQty === 9, 'inventory audit should record the movement');

    // A mismatched money-out amount must roll the whole restock back.
    expectThrow(
      () => financeRepo.recordExpense({
        storeId: store.id,
        actorId: manager.id,
        accountId: cash.id,
        amountCents: 100,
        category: 'restock',
        description: 'Mismatched restock',
        restockLines: [{ productId: product.id, qty: 1, unitCostCents: 150 }],
      }),
      'restock totals must match the money-out amount',
    );
    assert(productsRepo.byId(store.id, product.id)?.stockQty === 9, 'failed restock must not change stock');
    assert(financeRepo.balance(store.id, cash.id) === 350, 'failed restock must not change cash');

    // --- Refund debits the original sale account --------------------------
    const saleItems = salesRepo.items(checkout.sale.id);
    const refund = salesRepo.refund({
      storeId: store.id,
      saleId: checkout.sale.id,
      cashierId: manager.id,
      lines: [{ saleItemId: saleItems[0]!.id, qty: 1 }],
    });
    assert(financeRepo.balance(store.id, cash.id) === 100, 'refund should debit the original account');
    assert(productsRepo.byId(store.id, product.id)?.stockQty === 10, 'refund should restore stock');
    const refundPostings = financeRepo.recentTransactions(store.id).filter((tx) => tx.type === 'refund');
    assert(refundPostings.length === 1, 'refund should post exactly one refund transaction');

    // --- Purge removes the remaining net cash from the sale --------------
    salesRepo.purge({
      storeId: store.id,
      saleId: checkout.sale.id,
      actorId: root.id,
      actorEmail: 'finance-root@example.com',
      reason: 'Duplicate till entry',
    });
    assert(financeRepo.balance(store.id, cash.id) === -400, 'purge should reverse the un-refunded cash');
    assert(productsRepo.byId(store.id, product.id)?.stockQty === 12, 'purge should restock the un-refunded units');

    const saleTxIds = [
      ...financeTxIds(store.id, 'Sale', checkout.sale.id),
      ...financeTxIds(store.id, 'Refund', refund.id),
      ...financeTxIds(store.id, 'SalePurge', checkout.sale.id),
    ];
    assert(saleTxIds.length === 3, 'sale, refund, and purge should each have a posting');
    assert(ledgerNet(store.id, saleTxIds) === 0, 'a fully voided sale must net to zero in the ledger');

    // --- Historical backfill (idempotent, root-only) ----------------------
    assert(!financeRepo.hasUnpostedSales(store.id), 'live sales should already be posted');
    const legacyId = newId();
    const legacyAt = nowISO();
    getDB()
      .prepare(
        `INSERT INTO sales(id,storeId,customerId,cashierId,subtotalCents,discountCents,totalCents,
           paymentMethod,receiptNumber,status,note,idempotencyKey,createdAt,updatedAt)
         VALUES(?,?,NULL,?,?,0,?,?,?,?,?,NULL,?,?)`,
      )
      .run(
        legacyId,
        store.id,
        agent.id,
        400,
        400,
        'cash',
        'LEGACY-1',
        'completed',
        '',
        legacyAt,
        legacyAt,
      );
    assert(financeRepo.hasUnpostedSales(store.id), 'legacy sale should be detected as unposted');

    const backfill = financeRepo.backfillSales({ storeId: store.id, actorId: root.id });
    assert(backfill.sales === 1 && backfill.refunds === 0, 'backfill should post only the legacy sale');
    assert(!financeRepo.hasUnpostedSales(store.id), 'backfill should clear the unposted-sales flag');
    assert(financeRepo.balance(store.id, cash.id) === 0, 'backfill should credit the legacy cash sale');
    const secondBackfill = financeRepo.backfillSales({ storeId: store.id, actorId: root.id });
    assert(secondBackfill.sales === 0 && secondBackfill.refunds === 0, 'backfill must be idempotent');

    // --- Reconciliation: variance recorded, correction is permissioned ---
    const discrepancy = financeRepo.reconcileAccount({
      storeId: store.id,
      actorId: manager.id,
      accountId: cash.id,
      countedCents: 50,
      note: 'Counted the till',
    });
    assert(discrepancy.varianceCents === 50, 'reconciliation should record the variance');
    assert(discrepancy.status === 'discrepancy' && !discrepancy.adjustmentTransactionId, 'managers cannot auto-post a correction');
    assert(financeRepo.balance(store.id, cash.id) === 0, 'an unadjusted variance must not move money');

    const adjusted = financeRepo.reconcileAccount({
      storeId: store.id,
      actorId: root.id,
      accountId: cash.id,
      countedCents: 50,
      note: 'Root approved the variance',
    });
    assert(adjusted.status === 'adjusted' && !!adjusted.adjustmentTransactionId, 'root should be able to post the correction');
    assert(financeRepo.balance(store.id, cash.id) === 50, 'approved variance should adjust the balance');
    assert(financeRepo.reconciliations(store.id, cash.id).length === 2, 'both counts should be retained');

    // --- RBAC rejection at the repository boundary ------------------------
    expectThrow(
      () => financeRepo.recordExpense({
        storeId: store.id,
        actorId: agent.id,
        accountId: cash.id,
        amountCents: 10,
        category: 'other',
        description: 'Unauthorised spend',
      }),
      'sales agents must not record expenses',
    );
    expectThrow(
      () => financeRepo.recordAdjustment({
        storeId: store.id,
        actorId: manager.id,
        accountId: cash.id,
        deltaCents: 100,
        description: 'Unauthorised correction',
      }),
      'managers must not post adjustments',
    );
    expectThrow(
      () => financeRepo.backfillSales({ storeId: store.id, actorId: manager.id }),
      'managers must not backfill the ledger',
    );
    expectThrow(
      () => financeRepo.createAccount({
        storeId: store.id,
        actorId: manager.id,
        name: 'Illegal opening',
        kind: 'savings',
        openingBalanceCents: 500,
      }),
      'managers must not create accounts with an opening balance',
    );
    assert(!financeRepo.listAccounts(store.id).some((account) => account.name === 'Illegal opening'), 'rejected account must not persist');

    const savings = financeRepo.createAccount({
      storeId: store.id,
      actorId: manager.id,
      name: 'Restock Reserve',
      kind: 'savings',
    });
    assert(savings.balanceCents === 0, 'a normal manager account should start empty');
    financeRepo.archiveAccount({ storeId: store.id, actorId: manager.id, accountId: savings.id });
    assert(!financeRepo.listAccounts(store.id).some((account) => account.id === savings.id), 'archived accounts should leave the active list');

    // --- Tenant isolation ------------------------------------------------
    const otherStore = storesRepo.create({ slug: 'finance-other', name: 'Other Store' });
    assert(financeRepo.listAccounts(otherStore.id).length === 0, 'finance accounts must never leak across stores');
    assert(financeRepo.balance(otherStore.id, cash.id) === 0, 'balances must be scoped by store');
    expectThrow(
      () => financeRepo.recordExpense({
        storeId: otherStore.id,
        actorId: root.id,
        accountId: cash.id,
        amountCents: 10,
        category: 'other',
        description: 'Cross-store spend',
      }),
      'ledger lines must belong to the transaction store',
    );

    // --- Mobile routing + platform consolidation --------------------------
    const otherProduct = productsRepo.create(otherStore.id, {
      sku: 'OTH-1', name: 'Other Widget', costCents: 200, sellCents: 500, stockQty: 5,
    });
    salesRepo.checkout({
      storeId: otherStore.id,
      cashierId: root.id,
      customerId: null,
      lines: [{ productId: otherProduct.id, qty: 1 }],
      paymentMethod: 'mobile',
    });
    const otherAccounts = financeRepo.listAccounts(otherStore.id);
    const otherMobile = otherAccounts.find((account) => account.kind === 'mobile');
    const otherCash = otherAccounts.find((account) => account.kind === 'cash');
    assert(otherMobile?.balanceCents === 500, 'mobile sales should credit the mobile account');
    assert(otherCash?.balanceCents === 0, 'mobile sales must not land in cash');
    assert(otherAccounts.length === 3, 'each store gets its own default accounts');

    const summary = financeRepo.summary(store.id);
    assert(summary.cashCents === 350, 'store cash should be cash + bank');
    assert(summary.inventoryCostCents === 1332, 'inventory should be valued at weighted cost');
    assert(summary.totalFinanceCents === 1682, 'store finance = cash + inventory');
    assert(summary.monthExpenseCents === 300, 'month expenses should net out reversed expenses');
    const monthStart = new Date();
    const fromISO = new Date(monthStart.getFullYear(), monthStart.getMonth(), 1).toISOString();
    const toISO = new Date(monthStart.getFullYear(), monthStart.getMonth() + 1, 1).toISOString();
    const expenseBuckets = financeRepo.expenseBreakdown(store.id, fromISO, toISO);
    assert(
      expenseBuckets.length === 1 &&
        expenseBuckets[0]?.category === 'restock' &&
        expenseBuckets[0]?.cents === 300 &&
        expenseBuckets[0]?.count === 1,
      'expense breakdown should net out reversed rent and keep the restock',
    );
    const exportRows = financeRepo.exportEntries(store.id, fromISO, toISO);
    assert(exportRows.length > 0, 'ledger export should return posted entries in the selected period');
    assert(
      exportRows.every((row) => row.occurredAt >= fromISO && row.occurredAt < toISO),
      'ledger export should enforce its date range',
    );
    const accountExportRows = financeRepo.exportEntries(store.id, fromISO, toISO, bank!.id);
    assert(accountExportRows.length > 0, 'account export should include entries for that account');
    assert(
      accountExportRows.every((row) => row.accountId === bank!.id),
      'account export must be scoped to the selected account',
    );

    const platform = financeRepo.platformSummary();
    assert(platform.rows.length === 2, 'platform summary should include both stores');
    const mainRow = platform.rows.find((row) => row.storeId === store.id);
    assert(mainRow?.totalFinanceCents === 1682, 'platform row should mirror the store summary');
    assert(platform.cashCents === 850, 'platform cash should consolidate every store');
    assert(platform.inventoryCostCents === 2132, 'platform inventory should consolidate every store');
    assert(platform.totalFinanceCents === 2982, 'platform finance should consolidate cash + inventory');
    assert(platform.monthExpenseCents === 300, 'platform expenses should consolidate every store');
    assert(platform.currencies.length === 1 && platform.currencies[0] === 'USD', 'platform roll-up should report its currencies');

    // --- Append-only guarantees ------------------------------------------
    const entry = getDB().prepare<[], { id: string }>('SELECT id FROM finance_entries LIMIT 1').get();
    const transaction = getDB().prepare<[], { id: string }>('SELECT id FROM finance_transactions LIMIT 1').get();
    const reconciliation = getDB().prepare<[], { id: string }>('SELECT id FROM finance_reconciliations LIMIT 1').get();
    assert(entry && transaction && reconciliation, 'ledger fixture rows should exist');
    expectThrow(
      () => getDB().prepare('UPDATE finance_entries SET amountCents=amountCents+1 WHERE id=?').run(entry!.id),
      'finance entries must be append-only',
    );
    expectThrow(
      () => getDB().prepare('DELETE FROM finance_transactions WHERE id=?').run(transaction!.id),
      'finance transactions must be append-only',
    );
    expectThrow(
      () => getDB().prepare('UPDATE finance_reconciliations SET note=? WHERE id=?').run('tampered', reconciliation!.id),
      'finance reconciliations must be append-only',
    );

    // --- Audit trail + sync outbox ---------------------------------------
    const actions = new Set(
      (
        getDB()
          .prepare<[], { action: string }>('SELECT action FROM audit_events')
          .all() as Array<{ action: string }>
      ).map((row) => row.action),
    );
    for (const action of [
      'finance.expense',
      'finance.stock_purchase',
      'finance.money_in',
      'finance.transfer',
      'finance.reversal',
      'finance.reconcile',
      'finance.backfill',
      'finance.account_create',
      'finance.account_archive',
      'sale.purged',
    ]) {
      assert(actions.has(action), `audit trail should include ${action}`);
    }
    const financeAudit = getDB()
      .prepare<[], { actorEmail: string | null }>(
        "SELECT actorEmail FROM audit_events WHERE action LIKE 'finance.%' LIMIT 1",
      )
      .get();
    assert(!!financeAudit?.actorEmail, 'finance audit events should resolve the actor email');

    const collections = new Set(
      (
        getDB()
          .prepare<[], { collection: string }>('SELECT DISTINCT collection FROM outbox')
          .all() as Array<{ collection: string }>
      ).map((row) => row.collection),
    );
    for (const collection of [
      'FinanceAccount',
      'FinancePaymentAccount',
      'FinanceTransaction',
      'FinanceEntry',
      'FinanceReconciliation',
    ]) {
      assert(collections.has(collection), `sync outbox should include ${collection}`);
    }

    console.log('✅ finance ledger test passed');
  } finally {
    closeDB();
    for (const suffix of ['', '-wal', '-shm']) {
      try { fs.unlinkSync(dbPath + suffix); } catch { /* already absent */ }
    }
  }
}

main().catch((error) => {
  console.error('❌ finance ledger test failed:', error instanceof Error ? error.message : error);
  process.exit(1);
});
