/**
 * Isolated smoke test for procurement: suppliers -> purchase orders ->
 * receiving -> payables -> supplier payments.
 *
 * Covers the invariants that matter for inventory + money audits:
 *  - RBAC (manager/inventory/root) and tenant isolation
 *  - weighted-average stock cost on receipt and append-only receipts
 *  - payables in the finance summary and immutable payment postings
 *  - idempotency, full-receipt payment rule, and order cancellation
 *  - outbox entries for every synced collection
 */
import fs from 'node:fs';
import path from 'node:path';

const dbPath = path.resolve(process.cwd(), './data/procurement-test.db');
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
import { financeRepo } from '../src/lib/db/repositories/finance.repo';
import { procurementRepo } from '../src/lib/db/repositories/procurement.repo';
import { can, Permission } from '../src/lib/rbac';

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

function outboxCollections(): Set<string> {
  const rows = getDB()
    .prepare<[], { collection: string }>('SELECT DISTINCT collection FROM outbox')
    .all();
  return new Set(rows.map((row) => row.collection));
}

async function main() {
  getDB();
  try {
    // --- RBAC matrix ------------------------------------------------------
    assert(can(['ROOT_ADMIN'], Permission.ProcurementRead), 'root must read procurement');
    assert(can(['MANAGER'], Permission.ProcurementManage), 'managers manage suppliers and orders');
    assert(can(['MANAGER'], Permission.ProcurementReceive), 'managers receive stock');
    assert(can(['MANAGER'], Permission.ProcurementPay), 'managers pay suppliers');
    assert(can(['INVENTORY'], Permission.ProcurementRead), 'inventory reads procurement');
    assert(can(['INVENTORY'], Permission.ProcurementManage), 'inventory manages orders');
    assert(can(['INVENTORY'], Permission.ProcurementReceive), 'inventory receives stock');
    assert(!can(['INVENTORY'], Permission.ProcurementPay), 'inventory must not pay suppliers');
    for (const role of ['SALES_AGENT', 'VIEWER'] as const) {
      assert(!can([role], Permission.ProcurementRead), `${role} must not read procurement`);
    }

    // --- Fixtures ---------------------------------------------------------
    const root = await usersRepo.create({ email: 'proc-root@example.com', name: 'Root', password: 'TestPass!123', isRoot: true });
    const manager = await usersRepo.create({ email: 'proc-manager@example.com', name: 'Manager', password: 'TestPass!123' });
    const inventory = await usersRepo.create({ email: 'proc-inventory@example.com', name: 'Inventory', password: 'TestPass!123' });
    const outsider = await usersRepo.create({ email: 'proc-outsider@example.com', name: 'Outsider', password: 'TestPass!123' });
    const store = storesRepo.create({ slug: 'procurement-test', name: 'Procurement Test' });
    const otherStore = storesRepo.create({ slug: 'procurement-other', name: 'Other Store' });
    membershipsRepo.upsert(manager.id, store.id, 'MANAGER');
    membershipsRepo.upsert(inventory.id, store.id, 'INVENTORY');

    const product = productsRepo.create(store.id, {
      sku: 'PROC-1', name: 'Procurement Widget', costCents: 100, sellCents: 250, stockQty: 10,
    });
    financeRepo.ensureDefaults(store.id);
    const cash = financeRepo.listAccounts(store.id).find((account) => account.kind === 'cash');
    assert(cash, 'finance defaults should create a cash account');

    const supplier = procurementRepo.createSupplier({
      storeId: store.id,
      actorId: manager.id,
      name: 'Northside Wholesale',
      contactName: 'Amina Bello',
      phone: '+1 555 0100',
      email: 'orders@northside.test',
    });
    assert(supplier.status === 'active', 'new suppliers should be active');
    expectThrow(
      () => procurementRepo.createSupplier({ storeId: store.id, actorId: manager.id, name: 'northside wholesale' }),
      'duplicate active supplier names must be rejected',
    );
    expectThrow(
      () => procurementRepo.createSupplier({ storeId: store.id, actorId: outsider.id, name: 'Outsider Supply' }),
      'non-members must not create suppliers',
    );

    const updatedSupplier = procurementRepo.updateSupplier({
      storeId: store.id,
      actorId: manager.id,
      supplierId: supplier.id,
      name: 'Northside Wholesale Ltd',
      contactName: 'Amina Bello',
      phone: '+1 555 0111',
      email: 'orders@northside.test',
      notes: 'Delivers Tuesdays',
    });
    assert(updatedSupplier.name === 'Northside Wholesale Ltd', 'supplier updates should persist');

    // --- Draft + place ----------------------------------------------------
    const draft = procurementRepo.createPurchaseOrder({
      storeId: store.id,
      actorId: manager.id,
      supplierId: supplier.id,
      notes: 'Weekly restock',
      place: false,
      lines: [{ productId: product.id, qtyOrdered: 10, unitCostCents: 150 }],
    });
    assert(draft.status === 'draft', 'place=false should create a draft');
    assert(draft.totalCents === 1500, 'purchase order total should be qty × unit cost');
    assert(draft.number === 'PO-0001', 'the first order should be numbered PO-0001');
    const placed = procurementRepo.placePurchaseOrder({
      storeId: store.id,
      actorId: manager.id,
      purchaseOrderId: draft.id,
    });
    assert(placed.status === 'ordered' && placed.orderedAt, 'placing should timestamp and mark ordered');

    // --- Partial receive creates a payable, no cash movement yet ---------
    const partial = procurementRepo.receivePurchaseOrder({
      storeId: store.id,
      actorId: inventory.id,
      purchaseOrderId: draft.id,
      lines: [{ lineId: procurementRepo.purchaseOrder(store.id, draft.id)!.lines[0]!.id, qty: 4 }],
      note: 'First half of delivery',
    });
    assert(partial.status === 'partial', 'partial receipt should mark the order partial');
    assert(partial.receivedCents === 600, 'received value should be 4 × 150');
    assert(partial.paymentStatus === 'unpaid', 'received stock on credit should stay unpaid');

    const afterPartial = productsRepo.byId(store.id, product.id)!;
    assert(afterPartial.stockQty === 14, 'receiving should increase stock');
    assert(afterPartial.costCents === 114, 'weighted-average cost should be recalculated');

    const partialSummary = financeRepo.summary(store.id);
    assert(partialSummary.cashCents === 0, 'receiving on credit must not move cash');
    assert(partialSummary.inventoryCostCents === 14 * 114, 'inventory should be valued at the new cost');
    assert(partialSummary.payablesCents === 600, 'the unpaid received value should be a payable');
    assert(
      partialSummary.netFinanceCents === partialSummary.totalFinanceCents - 600,
      'net finance should subtract supplier payables',
    );

    expectThrow(
      () => procurementRepo.receivePurchaseOrder({
        storeId: store.id,
        actorId: manager.id,
        purchaseOrderId: draft.id,
        lines: [{ lineId: procurementRepo.purchaseOrder(store.id, draft.id)!.lines[0]!.id, qty: 2 }],
        paidFromAccountId: cash!.id,
      }),
      'paying a partially received order must be rejected',
    );

    // --- Complete the receipt --------------------------------------------
    const complete = procurementRepo.receivePurchaseOrder({
      storeId: store.id,
      actorId: manager.id,
      purchaseOrderId: draft.id,
      lines: [{ lineId: procurementRepo.purchaseOrder(store.id, draft.id)!.lines[0]!.id, qty: 6 }],
      note: 'Balance of delivery',
    });
    assert(complete.status === 'received', 'receiving everything should mark the order received');
    assert(complete.receivedCents === 1500, 'full received value should be 10 × 150');
    assert(complete.paymentStatus === 'unpaid', 'full receipt should still be unpaid until payment');

    const afterComplete = productsRepo.byId(store.id, product.id)!;
    assert(afterComplete.stockQty === 20, 'all received units should be in stock');
    assert(afterComplete.costCents === 125, 'weighted-average cost should include both receipts');

    const inventoryAudit = productsRepo.inventoryAudit(store.id, product.id);
    assert(inventoryAudit.length === 2, 'each receipt should write an inventory audit');
    assert(
      inventoryAudit.every((row) => row.reason.includes('PO-0001')),
      'receipt audits should reference the purchase order',
    );

    // --- Pay the supplier: immutable expense, payable cleared ------------
    expectThrow(
      () => procurementRepo.payPurchaseOrder({
        storeId: store.id,
        actorId: inventory.id,
        purchaseOrderId: draft.id,
        accountId: cash!.id,
      }),
      'inventory staff must not pay suppliers',
    );
    const paid = procurementRepo.payPurchaseOrder({
      storeId: store.id,
      actorId: manager.id,
      purchaseOrderId: draft.id,
      accountId: cash!.id,
    });
    assert(paid.paymentStatus === 'paid' && paid.paidAt, 'payment should mark the order paid');
    assert(paid.paymentTransactionId, 'payment should link to its ledger transaction');
    assert(financeRepo.balance(store.id, cash!.id) === -1500, 'payment should debit the chosen account');

    const paymentTx = getDB()
      .prepare<[string, string], { id: string; category: string; amountCents: number; type: string }>(
        `SELECT id, category, amountCents, type FROM finance_transactions
         WHERE storeId=? AND sourceType='PurchaseOrder' AND sourceId=?`,
      )
      .get(store.id, draft.id);
    assert(paymentTx?.category === 'supplier_payment', 'payment should use the supplier_payment category');
    assert(paymentTx?.amountCents === 1500 && paymentTx.type === 'expense', 'payment should post a 1500 expense');
    expectThrow(
      () => procurementRepo.payPurchaseOrder({
        storeId: store.id,
        actorId: manager.id,
        purchaseOrderId: draft.id,
        accountId: cash!.id,
      }),
      'paying twice must be rejected',
    );

    const paidSummary = financeRepo.summary(store.id);
    assert(paidSummary.payablesCents === 0, 'paying should clear supplier payables');
    assert(paidSummary.cashCents === -1500, 'cash should reflect the supplier payment');

    // --- Receive and pay in one operation -------------------------------
    const immediateOrder = procurementRepo.createPurchaseOrder({
      storeId: store.id,
      actorId: manager.id,
      supplierId: supplier.id,
      lines: [{ productId: product.id, qtyOrdered: 2, unitCostCents: 200 }],
    });
    const immediateLine = procurementRepo.purchaseOrder(store.id, immediateOrder.id)!.lines[0]!;
    const paidOnReceipt = procurementRepo.receivePurchaseOrder({
      storeId: store.id,
      actorId: manager.id,
      purchaseOrderId: immediateOrder.id,
      lines: [{ lineId: immediateLine.id, qty: 2 }],
      paidFromAccountId: cash.id,
    });
    const persistedImmediateOrder = procurementRepo.purchaseOrder(store.id, immediateOrder.id)!.order;
    assert(paidOnReceipt.status === 'received', 'immediate payment should return a fully received order');
    assert(paidOnReceipt.paymentStatus === 'paid', 'immediate payment should return a paid order');
    assert(persistedImmediateOrder.status === 'received', 'immediate payment should persist the received status');
    assert(persistedImmediateOrder.receivedCents === 400, 'immediate payment should persist the received value');
    assert(persistedImmediateOrder.receivedAt, 'immediate payment should persist the received timestamp');
    assert(persistedImmediateOrder.paymentStatus === 'paid', 'immediate payment should persist paid status');
    assert(financeRepo.summary(store.id).payablesCents === 0, 'immediate payment should not leave a payable');
    assert(financeRepo.balance(store.id, cash.id) === -1900, 'immediate payment should debit the account');

    const supplierStats = procurementRepo.listSuppliers(store.id).find((row) => row.id === supplier.id)!;
    assert(supplierStats.orderCount === 2, 'supplier should have both orders');
    assert(supplierStats.totalReceivedCents === 1900, 'supplier received value should aggregate orders');
    assert(supplierStats.outstandingCents === 0, 'paid orders should not be outstanding');

    const summary = procurementRepo.summary(store.id);
    assert(summary.payablesCents === 0, 'procurement summary should reflect payment');
    assert(summary.receivedThisMonthCents === 1900, 'received-this-month should sum receipt lines');
    assert(summary.openOrders === 0, 'fully received orders should not be open');

    // --- Receipts are append-only ----------------------------------------
    const receiptId = procurementRepo.purchaseOrder(store.id, draft.id)!.receipts[0]!.id;
    expectThrow(
      () => getDB().prepare('UPDATE purchase_receipts SET note=? WHERE id=?').run('tampered', receiptId),
      'purchase receipts must be append-only',
    );
    expectThrow(
      () => getDB().prepare('DELETE FROM purchase_receipt_lines WHERE receiptId=?').run(receiptId),
      'purchase receipt lines must be append-only',
    );

    // --- Cancellation -----------------------------------------------------
    const cancelledDraft = procurementRepo.createPurchaseOrder({
      storeId: store.id,
      actorId: manager.id,
      supplierId: supplier.id,
      place: false,
      lines: [{ productId: product.id, qtyOrdered: 2, unitCostCents: 125 }],
    });
    const cancelled = procurementRepo.cancelPurchaseOrder({
      storeId: store.id,
      actorId: manager.id,
      purchaseOrderId: cancelledDraft.id,
    });
    assert(cancelled.status === 'cancelled' && cancelled.cancelledAt, 'draft orders should cancel');
    expectThrow(
      () => procurementRepo.receivePurchaseOrder({
        storeId: store.id,
        actorId: manager.id,
        purchaseOrderId: cancelled.id,
        lines: [{ lineId: procurementRepo.purchaseOrder(store.id, cancelled.id)!.lines[0]!.id, qty: 1 }],
      }),
      'cancelled orders must not receive stock',
    );

    // --- Tenant isolation -------------------------------------------------
    assert(procurementRepo.purchaseOrder(otherStore.id, draft.id) === undefined, 'orders must not cross stores');
    expectThrow(
      () => procurementRepo.createSupplier({ storeId: otherStore.id, actorId: manager.id, name: 'Cross-store' }),
      'a manager of one store must not write to another',
    );
    const rootSupplier = procurementRepo.createSupplier({
      storeId: otherStore.id,
      actorId: root.id,
      name: 'Other Store Supply',
    });
    assert(rootSupplier.storeId === otherStore.id, 'root can create a supplier in another store');
    assert(procurementRepo.listSuppliers(store.id).every((row) => row.storeId === store.id), 'supplier lists are tenant-scoped');

    // --- Reorder suggestions ---------------------------------------------
    const low = productsRepo.byId(store.id, product.id)!;
    productsRepo.update(store.id, product.id, { lowStockThreshold: Math.max(low.stockQty, 20) });
    const suggestions = procurementRepo.reorderSuggestions(store.id);
    const suggestion = suggestions.find((row) => row.productId === product.id);
    assert(suggestion, 'a product at its threshold should be suggested for reorder');
    assert(suggestion.suggestedQty >= 1, 'reorder suggestions should propose a positive quantity');

    // --- Mongoose outbox collections -------------------------------------
    const collections = outboxCollections();
    for (const name of ['Supplier', 'PurchaseOrder', 'PurchaseOrderLine', 'PurchaseReceipt', 'PurchaseReceiptLine', 'FinanceTransaction', 'InventoryAudit']) {
      assert(collections.has(name), `${name} should be queued for sync`);
    }

    console.log('✓ procurement smoke test passed');
  } finally {
    closeDB();
    for (const suffix of ['', '-wal', '-shm']) {
      try { fs.unlinkSync(dbPath + suffix); } catch { /* already absent */ }
    }
  }
}

main().catch((error) => {
  console.error('✗ procurement smoke test failed:', error instanceof Error ? error.message : error);
  process.exit(1);
});
