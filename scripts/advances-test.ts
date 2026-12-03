/** Isolated smoke test covering platform advances: CSV safety, variants, split tender, shifts, stocktake, bulk import, two-step transfers, branch catalog sync, consolidated reports, audit filters, and storefront variant/inquiry flows. */
import fs from 'node:fs';
import path from 'node:path';

const dbPath = path.resolve(process.cwd(), './data/advances-test.db');
process.env.SQLITE_PATH = dbPath;
process.env.SESSION_PASSWORD =
  process.env.SESSION_PASSWORD ?? '12345678901234567890123456789012';
for (const suffix of ['', '-wal', '-shm']) {
  try {
    fs.unlinkSync(dbPath + suffix);
  } catch {
    /* already absent */
  }
}

import { closeDB, getDB } from '../src/lib/db/sqlite';
import { csvCell, buildCsv, parseCsv } from '../src/lib/csv';
import { usersRepo } from '../src/lib/db/repositories/users.repo';
import { storesRepo } from '../src/lib/db/repositories/stores.repo';
import { membershipsRepo } from '../src/lib/db/repositories/memberships.repo';
import { productsRepo } from '../src/lib/db/repositories/products.repo';
import { salesRepo } from '../src/lib/db/repositories/sales.repo';
import { transfersRepo } from '../src/lib/db/repositories/transfers.repo';
import { multistoreRepo } from '../src/lib/db/repositories/multistore.repo';
import { auditRepo } from '../src/lib/db/repositories/audit.repo';
import { storefrontRepo } from '../src/lib/db/repositories/storefront.repo';

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

async function main() {
  getDB();
  try {
    // -----------------------------------------------------------------------
    // 1. CSV formula neutralization & RFC-4180 round-trip
    // -----------------------------------------------------------------------
    assert(csvCell('=SUM(A1:A2)') === "'=SUM(A1:A2)", 'should prefix leading = formula');
    assert(
      csvCell('=CMD("calc")') === '"\'=CMD(""calc"")"',
      'should both prefix leading = and escape embedded quotes per RFC-4180',
    );
    assert(csvCell('+1+2') === "'+1+2", 'should prefix leading +');
    assert(csvCell('-100') === "'-100", 'should prefix leading -');
    assert(csvCell('@SUM(A1:A2)') === "'@SUM(A1:A2)", 'should prefix leading @');

    const csvDoc = buildCsv(
      ['SKU', 'Name', 'Notes'],
      [['SKU-1', 'Espresso, "Dark"', '=HYPERLINK("https://evil.example")']],
    );
    const parsedCsv = parseCsv(csvDoc);
    assert(parsedCsv.length === 2, 'CSV round-trip should produce header + 1 row');
    assert(parsedCsv[1]?.[1] === 'Espresso, "Dark"', 'quoted commas and quotes should round-trip');
    assert(
      parsedCsv[1]?.[2]?.startsWith("'="),
      'formula cell should retain safe apostrophe prefix',
    );

    // -----------------------------------------------------------------------
    // 2. Setup stores & RBAC actors
    // -----------------------------------------------------------------------
    const manager = await usersRepo.create({
      email: 'adv-mgr@example.com',
      name: 'Advance Manager',
      password: 'TestPass!123',
    });
    const cashier = await usersRepo.create({
      email: 'adv-cashier@example.com',
      name: 'Advance Cashier',
      password: 'TestPass!123',
    });

    const storeA = storesRepo.create({
      slug: 'adv-flagship',
      name: 'Flagship Branch',
      currency: 'USD',
    });
    const storeB = storesRepo.create({
      slug: 'adv-annex',
      name: 'Annex Branch',
      currency: 'USD',
    });

    membershipsRepo.upsert(manager.id, storeA.id, 'MANAGER');
    membershipsRepo.upsert(manager.id, storeB.id, 'MANAGER');
    membershipsRepo.upsert(cashier.id, storeA.id, 'SALES_AGENT');

    // -----------------------------------------------------------------------
    // 3. Product variants CRUD & guardrails
    // -----------------------------------------------------------------------
    const hoodie = productsRepo.create(storeA.id, {
      sku: 'HOODIE-BASE',
      name: 'Heavyweight Hoodie',
      costCents: 2000,
      sellCents: 5000,
      stockQty: 20,
      lowStockThreshold: 4,
    });

    let dupRejected = false;
    try {
      productsRepo.saveVariantsForProduct(storeA.id, hoodie.id, [
        { sku: 'HOODIE-M', name: 'Medium', priceDeltaCents: 0, stockQty: 10 },
        { sku: 'hoodie-m', name: 'Medium Dup', priceDeltaCents: 0, stockQty: 5 },
      ]);
    } catch {
      dupRejected = true;
    }
    assert(dupRejected, 'duplicate variant SKU must be rejected');

    let negPriceRejected = false;
    try {
      productsRepo.saveVariantsForProduct(storeA.id, hoodie.id, [
        { sku: 'HOODIE-NEG', name: 'Bad Delta', priceDeltaCents: -6000, stockQty: 5 },
      ]);
    } catch {
      negPriceRejected = true;
    }
    assert(negPriceRejected, 'variant causing negative net price must be rejected');

    const variants = productsRepo.saveVariantsForProduct(storeA.id, hoodie.id, [
      { sku: 'HOODIE-M', name: 'Black / M', priceDeltaCents: 0, stockQty: 10 },
      { sku: 'HOODIE-XL', name: 'Black / XL', priceDeltaCents: 500, stockQty: 10 },
    ]);
    assert(variants.length === 2, 'two hoodie variants should be saved');
    const xlVariant = variants.find((v) => v.sku === 'HOODIE-XL')!;

    // -----------------------------------------------------------------------
    // 4. POS Till Shift + Split-tender Checkout + Partial Refund + Close Shift
    // -----------------------------------------------------------------------
    const openingFloatCents = 10000;
    const shift = salesRepo.openShift({
      storeId: storeA.id,
      cashierId: cashier.id,
      actorEmail: cashier.email,
      openingFloatCents,
      note: 'Morning register open',
    });
    assert(shift.status === 'open', 'shift should open');

    // Double open shift must fail
    let doubleOpenRejected = false;
    try {
      salesRepo.openShift({
        storeId: storeA.id,
        cashierId: cashier.id,
        openingFloatCents: 5000,
      });
    } catch {
      doubleOpenRejected = true;
    }
    assert(doubleOpenRejected, 'cannot open a second till shift while one is open');

    // Qty 2 of XL variant (unit price 5000 + 500 = 5500 -> total 11000 cents)
    // Split payment: 7000 cash + 4000 card
    const checkoutRes = salesRepo.checkout({
      storeId: storeA.id,
      cashierId: cashier.id,
      customerId: null,
      lines: [{ productId: hoodie.id, variantId: xlVariant.id, qty: 2 }],
      payments: [
        { method: 'cash', amountCents: 7000 },
        { method: 'card', amountCents: 4000 },
      ],
    });
    assert(checkoutRes.sale.paymentMethod === 'split', 'sale method should record split');
    assert(checkoutRes.payments.length === 2, 'two split payment legs should persist');
    assert(productsRepo.byId(storeA.id, hoodie.id)?.stockQty === 18, 'parent stock should drop from 20 to 18');
    assert(
      productsRepo.variantsForProduct(storeA.id, hoodie.id).find((v) => v.id === xlVariant.id)?.stockQty === 8,
      'variant stock should drop from 10 to 8',
    );

    const summaryAfterSale = salesRepo.dailySummary(storeA.id, new Date());
    assert(summaryAfterSale.byPaymentMethod.cash?.cents === 7000, 'daily summary should credit 7000 cash');
    assert(summaryAfterSale.byPaymentMethod.card?.cents === 4000, 'daily summary should credit 4000 card');

    // Partial refund: 1 of the 2 XL hoodies (5500 cents total -> proportional cash = Math.round(5500 * 7000 / 11000) = 3500 cents)
    const saleItem = checkoutRes.items[0]!;
    const refundRes = salesRepo.refund({
      storeId: storeA.id,
      saleId: checkoutRes.sale.id,
      cashierId: manager.id,
      reason: 'Size exchange',
      lines: [{ saleItemId: saleItem.id, qty: 1 }],
    });
    assert(refundRes.totalRefundCents === 5500, 'partial refund should total 5500 cents');
    assert(productsRepo.byId(storeA.id, hoodie.id)?.stockQty === 19, 'partial refund restocks parent to 19');
    assert(
      productsRepo.variantsForProduct(storeA.id, hoodie.id).find((v) => v.id === xlVariant.id)?.stockQty === 9,
      'partial refund restocks variant to 9',
    );

    const expected = salesRepo.expectedCashForShift(
      storeA.id,
      shift.openedAt,
      openingFloatCents,
    );
    const saleRow = salesRepo.byId(storeA.id, checkoutRes.sale.id);
    assert(
      expected.cashSalesCents === 7000,
      `expected cash sales must be 7000 (got cashSales=${expected.cashSalesCents}, cashRefunds=${expected.cashRefundsCents}, saleStatus=${saleRow?.status}, openedAt=${shift.openedAt}, saleCreated=${saleRow?.createdAt})`,
    );
    assert(
      expected.cashRefundsCents === 3500,
      `proportional cash refund must be 3500 (got ${expected.cashRefundsCents})`,
    );
    assert(
      expected.expectedCashCents === 13500,
      `expected cash in till = 13500 (got ${expected.expectedCashCents})`,
    );

    const closedShift = salesRepo.closeShift({
      storeId: storeA.id,
      shiftId: shift.id,
      actorId: manager.id,
      actorEmail: manager.email,
      countedCashCents: 13400,
      note: '1 dollar coin short',
    });
    assert(closedShift.status === 'closed', 'shift should close');
    assert(closedShift.expectedCashCents === 13500, 'closed shift stores expected 13500');
    assert(closedShift.varianceCents === -100, 'variance should be -100 cents');

    // Purge test sale to confirm remaining qty (1) returns and variant hits 10 / parent hits 20
    salesRepo.purge({
      storeId: storeA.id,
      saleId: checkoutRes.sale.id,
      actorId: manager.id,
      actorEmail: manager.email,
      reason: 'Cleanup test transaction',
    });
    assert(productsRepo.byId(storeA.id, hoodie.id)?.stockQty === 20, 'purge returns unrefunded unit to 20');
    assert(
      productsRepo.variantsForProduct(storeA.id, hoodie.id).find((v) => v.id === xlVariant.id)?.stockQty === 10,
      'purge returns unrefunded variant unit to 10',
    );

    // -----------------------------------------------------------------------
    // 5. Batch stocktake & bulk CSV catalog import (preserving cost for non-cost editor)
    // -----------------------------------------------------------------------
    const stocktake = productsRepo.batchStocktake(
      storeA.id,
      manager.id,
      manager.email,
      [{ productId: hoodie.id, countedQty: 22 }],
      'Shelf recount',
    );
    assert(stocktake.adjustedCount === 1 && stocktake.totalDelta === 2, 'stocktake adjusts hoodie +2');
    assert(productsRepo.byId(storeA.id, hoodie.id)?.stockQty === 22, 'hoodie qty updated to 22');

    // Bulk import with canWriteCost=false preserves hoodie's existing 2000 cost
    const importDeniedCost = productsRepo.bulkUpsertCatalog(
      storeA.id,
      cashier.id,
      cashier.email,
      [
        {
          sku: 'HOODIE-BASE',
          name: 'Heavyweight Hoodie V2',
          costCents: 9999,
          sellCents: 5200,
          stockQty: 25,
        },
        {
          sku: 'CAP-CLSC',
          name: 'Classic Cap',
          categoryName: 'Accessories',
          costCents: 800,
          sellCents: 2200,
          stockQty: 30,
        },
      ],
      false,
    );
    assert(
      importDeniedCost.createdCount === 1 && importDeniedCost.updatedCount === 1,
      'bulk import creates CAP-CLSC and updates HOODIE-BASE',
    );
    const updatedHoodie = productsRepo.byId(storeA.id, hoodie.id)!;
    assert(updatedHoodie.costCents === 2000, 'existing cost must be preserved when canWriteCost=false');
    assert(updatedHoodie.sellCents === 5200 && updatedHoodie.stockQty === 25, 'sell price and stock updated');
    const createdCap = productsRepo.list(storeA.id).find((p) => p.sku === 'CAP-CLSC')!;
    assert(createdCap.costCents === 0, 'new product cost must default to 0 when canWriteCost=false');

    // -----------------------------------------------------------------------
    // 6. Two-step dispatch -> partial receive, and dispatch -> cancel
    // -----------------------------------------------------------------------
    const dispatched = transfersRepo.transferStock({
      fromStoreId: storeA.id,
      toStoreId: storeB.id,
      actorId: manager.id,
      note: 'Box #1 via courier',
      autoCreateMissing: true,
      mode: 'dispatch',
      lines: [{ fromProductId: hoodie.id, qty: 6 }],
    });
    assert(dispatched.status === 'in_transit', 'dispatched transfer starts in_transit');
    assert(productsRepo.byId(storeA.id, hoodie.id)?.stockQty === 19, 'source drops 25 -> 19 on dispatch');
    const branchBHoodie = productsRepo.list(storeB.id).find((p) => p.sku === 'HOODIE-BASE')!;
    assert(branchBHoodie.stockQty === 0, 'destination remains 0 while in transit');

    const dispItem = dispatched.items[0]!;
    const receivedRes = transfersRepo.receiveTransfer({
      transferId: dispatched.id,
      actorId: manager.id,
      note: '5 received intact',
      receivedQtys: { [dispItem.id]: 5 },
    });
    assert(receivedRes.action === 'received', 'resolution action should be received');
    assert(productsRepo.byId(storeB.id, branchBHoodie.id)?.stockQty === 5, 'destination should receive 5');
    assert(
      transfersRepo.listForStore(storeB.id)[0]?.status === 'received',
      'listForStore should surface resolved status',
    );

    const dispatchedCancel = transfersRepo.transferStock({
      fromStoreId: storeA.id,
      toStoreId: storeB.id,
      actorId: manager.id,
      note: 'Misrouted box',
      mode: 'dispatch',
      lines: [{ fromProductId: hoodie.id, qty: 4 }],
    });
    assert(productsRepo.byId(storeA.id, hoodie.id)?.stockQty === 15, 'source drops 19 -> 15');
    const cancelRes = transfersRepo.cancelTransfer({
      transferId: dispatchedCancel.id,
      actorId: manager.id,
      note: 'Returned to flagship',
    });
    assert(cancelRes.action === 'cancelled', 'resolution action should be cancelled');
    assert(productsRepo.byId(storeA.id, hoodie.id)?.stockQty === 19, 'cancelled transfer restores stock to 19');

    // -----------------------------------------------------------------------
    // 7. Cross-branch catalog sync, consolidated report & audit filtering
    // -----------------------------------------------------------------------
    let costSyncBlocked = false;
    try {
      transfersRepo.syncBranchCatalog({
        fromStoreId: storeA.id,
        toStoreIds: [storeB.id],
        actorId: cashier.id,
        skus: ['HOODIE-BASE'],
        syncSell: true,
        syncCost: true,
        syncActive: false,
        syncDescription: false,
      });
    } catch {
      costSyncBlocked = true;
    }
    assert(costSyncBlocked, 'user without cost permission must not sync cost prices');

    // Update cost & sell on storeA and sync across to storeB
    productsRepo.update(storeA.id, hoodie.id, { sellCents: 5500, costCents: 2100 });
    const syncRes = transfersRepo.syncBranchCatalog({
      fromStoreId: storeA.id,
      toStoreIds: [storeB.id],
      actorId: manager.id,
      skus: ['HOODIE-BASE'],
      syncSell: true,
      syncCost: true,
      syncActive: false,
      syncDescription: false,
    });
    assert(syncRes.updatedCount === 1, 'syncBranchCatalog should update 1 SKU in Branch B');
    const syncedDest = productsRepo.byId(storeB.id, branchBHoodie.id)!;
    assert(syncedDest.sellCents === 5500 && syncedDest.costCents === 2100, 'branch B prices must match branch A');

    // Complete fresh sale in Store A & Store B for consolidated report check
    salesRepo.checkout({
      storeId: storeA.id,
      cashierId: manager.id,
      customerId: null,
      lines: [{ productId: hoodie.id, qty: 2 }],
      paymentMethod: 'card',
    });
    salesRepo.checkout({
      storeId: storeB.id,
      cashierId: manager.id,
      customerId: null,
      lines: [{ productId: branchBHoodie.id, qty: 1 }],
      paymentMethod: 'cash',
    });

    const dayStart = new Date();
    dayStart.setHours(0, 0, 0, 0);
    const dayEnd = new Date(dayStart.getTime() + 86_400_000);
    const mgrReport = multistoreRepo.getConsolidatedReport(manager.id, false, {
      fromISO: dayStart.toISOString(),
      toISO: dayEnd.toISOString(),
    });
    assert(mgrReport.branchRows.length === 2, 'manager report should include 2 branches');
    assert(mgrReport.currencyTotals[0]?.netSalesCents === 16500, 'network net sales = (2*5500) + 5500 = 16500');

    const cashierReport = multistoreRepo.getConsolidatedReport(cashier.id, false, {
      fromISO: dayStart.toISOString(),
      toISO: dayEnd.toISOString(),
    });
    assert(cashierReport.branchRows.length === 1, 'cashier report strictly scoped to 1 branch');
    assert(cashierReport.branchRows[0]?.profitCents === null, 'cashier must not see profit in consolidated report');

    // Audit query filters
    const stocktakeAudits = auditRepo.query({
      storeId: storeA.id,
      actionPrefix: 'product.stocktake',
      actorEmail: 'adv-mgr',
    });
    assert(stocktakeAudits.length >= 1, 'auditRepo.query should match product.stocktake by prefix & email');

    // -----------------------------------------------------------------------
    // 8. Storefront variant checkout & inquiry reply
    // -----------------------------------------------------------------------
    storefrontRepo.ensureForStore(storeA.id, manager.id);
    const sf = storefrontRepo.update(storeA.id, { status: 'live' });
    const pubHoodie = storefrontRepo.publicProducts(storeA.id).find((p) => p.id === hoodie.id);
    assert(pubHoodie && pubHoodie.variants && pubHoodie.variants.length === 2, 'public catalog exposes active variants');

    const sfOrder = storefrontRepo.createOrder({
      storefrontId: sf.id,
      customerName: 'Sam Shopper',
      customerEmail: 'sam@example.com',
      fulfillment: 'pickup',
      lines: [{ productId: hoodie.id, variantId: xlVariant.id, qty: 1 }],
    });
    // Base sellCents is 5500 + xl priceDeltaCents 500 = 6000
    assert(sfOrder.items[0]?.variantId === xlVariant.id, 'storefront order item keeps variantId');
    assert(sfOrder.order.totalCents === 6000, 'storefront order prices variant delta correctly');

    const paidOrder = storefrontRepo.markPaid({ orderId: sfOrder.order.id, actorId: manager.id });
    assert(paidOrder.status === 'paid', 'storefront order marks paid');
    assert(
      productsRepo.variantsForProduct(storeA.id, hoodie.id).find((v) => v.id === xlVariant.id)?.stockQty === 9,
      'paying storefront variant order deducts variant stock',
    );

    const inquiry = storefrontRepo.createContact({
      storeId: storeA.id,
      storefrontId: sf.id,
      customerName: 'Sam Shopper',
      customerEmail: 'sam@example.com',
      subject: 'Sizing question',
      message: 'Do you restock XXL?',
    });
    const replied = storefrontRepo.replyToContact(
      storeA.id,
      inquiry.id,
      manager.id,
      'Replied via email — XXL arrives Friday.',
    );
    assert(replied?.status === 'replied' && !!replied.repliedAt, 'inquiry stores reply note and timestamp');

    console.log('✓ platform advances smoke test passed');
  } finally {
    closeDB();
    for (const suffix of ['', '-wal', '-shm']) {
      try {
        fs.unlinkSync(dbPath + suffix);
      } catch {
        /* already absent */
      }
    }
  }
}

main().catch((error) => {
  console.error('✗ platform advances smoke test failed:', error instanceof Error ? error.message : error);
  process.exit(1);
});
