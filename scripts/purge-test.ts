/** Isolated smoke test for the enterprise-style sale purge (void). */
import fs from 'node:fs';
import path from 'node:path';

const dbPath = path.resolve(process.cwd(), './data/purge-test.db');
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
import { can, Permission } from '../src/lib/rbac';

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

async function main() {
  getDB();
  try {
    // --- RBAC gates: a fraudulent manager must never wipe transactions -----
    assert(can(['ROOT_ADMIN'], Permission.SalesPurge), 'root admin must be able to purge');
    assert(!can(['MANAGER'], Permission.SalesPurge), 'a manager must never purge sales');
    assert(!can(['SALES_AGENT'], Permission.SalesPurge), 'staff must never purge sales');
    assert(can(['ROOT_ADMIN'], Permission.SalesPurgedRead), 'root sees purged records');
    assert(can(['MANAGER'], Permission.SalesPurgedRead), 'managers (higher-ups) see purged records');
    assert(!can(['SALES_AGENT'], Permission.SalesPurgedRead), 'sales agents must not see purged records');
    assert(!can(['VIEWER'], Permission.SalesPurgedRead), 'viewers must not see purged records');

    // --- Fixture ----------------------------------------------------------
    const admin = await usersRepo.create({ email: 'purge-admin@example.com', name: 'Admin', password: 'TestPass!123', isRoot: true });
    const store = storesRepo.create({ slug: 'purge-test', name: 'Purge Test' });
    membershipsRepo.upsert(admin.id, store.id, 'ROOT_ADMIN');
    const product = productsRepo.create(store.id, { sku: 'PURGE-1', name: 'Purge Widget', costCents: 100, sellCents: 250, stockQty: 10 });

    // --- Checkout + partial refund ---------------------------------------
    const checkout = salesRepo.checkout({ storeId: store.id, cashierId: admin.id, customerId: null, lines: [{ productId: product.id, qty: 3 }] });
    assert(productsRepo.byId(store.id, product.id)?.stockQty === 7, 'checkout should decrement stock to 7');
    const saleItems = salesRepo.items(checkout.sale.id);
    salesRepo.refund({ storeId: store.id, saleId: checkout.sale.id, cashierId: admin.id, lines: [{ saleItemId: saleItems[0]!.id, qty: 1 }] });
    assert(productsRepo.byId(store.id, product.id)?.stockQty === 8, 'refund should restock 1 → 8');
    assert(salesRepo.list(store.id).length === 1, 'live sale should be listed');

    // --- Purge ------------------------------------------------------------
    const purged = salesRepo.purge({
      storeId: store.id,
      saleId: checkout.sale.id,
      actorId: admin.id,
      actorEmail: 'purge-admin@example.com',
      reason: 'Duplicate till entry',
    });
    assert(!!purged.deletedAt && purged.purgedAt === purged.deletedAt, 'purge should stamp deletedAt + purgedAt');
    assert(purged.purgeReason === 'Duplicate till entry', 'reason should be stored on the record');
    assert(purged.purgedBy === admin.id, 'purge should record who did it');

    // Wipe the slate clean: the 2 units not yet refunded return to stock.
    assert(productsRepo.byId(store.id, product.id)?.stockQty === 10, 'purge should restock the un-refunded qty → back to 10');

    // Hidden from everyday sales RBAC...
    assert(salesRepo.list(store.id).length === 0, 'purged sale must leave the live list');
    assert(salesRepo.byId(store.id, checkout.sale.id) === undefined, 'byId must not resolve purged sales');
    // ...but retained for higher-ups.
    const oversight = salesRepo.purgedList(store.id);
    assert(oversight.length === 1 && oversight[0]!.id === checkout.sale.id, 'purgedList should retain the record for oversight');
    assert(salesRepo.purgedById(store.id, checkout.sale.id)?.id === checkout.sale.id, 'purgedById should resolve for higher-ups');

    // Reports: the sale AND its refunds leave every money report.
    const summary = salesRepo.dailySummary(store.id, new Date());
    assert(summary.count === 0 && summary.totalCents === 0, 'purged sale must leave the cash-up report');
    assert(summary.refundsCount === 0 && summary.refundsCents === 0, "the purged sale's refunds must leave the cash-up report");

    // Immutable audit trail, committed atomically with the purge.
    const audit = getDB()
      .prepare('SELECT entityId, metadataJson, actorId FROM audit_events WHERE action=?')
      .all('sale.purged') as Array<{ entityId: string; metadataJson: string; actorId: string }>;
    assert(audit.length === 1, 'purge must write exactly one audit event');
    assert(audit[0]!.entityId === checkout.sale.id && audit[0]!.actorId === admin.id, 'audit event should reference the sale and actor');
    assert(JSON.parse(audit[0]!.metadataJson).reason === 'Duplicate till entry', 'audit event should keep the reason');

    // Sync: a soft_delete outbox entry carries purge metadata to Mongo.
    const outbox = getDB()
      .prepare('SELECT payloadJson FROM outbox WHERE collection=? AND op=? AND docId=?')
      .all('Sale', 'soft_delete', checkout.sale.id) as Array<{ payloadJson: string }>;
    assert(outbox.length === 1, 'purge should enqueue a Sale soft_delete');
    assert(!!JSON.parse(outbox[0]!.payloadJson).purgedAt, 'sync payload should carry purge metadata');

    // Purging twice must fail loudly instead of double-restocking.
    let doublePurgeRejected = false;
    try {
      salesRepo.purge({ storeId: store.id, saleId: checkout.sale.id, actorId: admin.id, reason: 'again' });
    } catch {
      doublePurgeRejected = true;
    }
    assert(doublePurgeRejected, 'a purged sale must not be purgeable again');

    console.log('✅ purge test passed');
  } finally {
    closeDB();
  }
}

main().catch((error) => {
  console.error('❌ purge test failed:', error);
  process.exit(1);
});
