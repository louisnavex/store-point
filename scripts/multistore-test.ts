/** Isolated smoke test for multistore transfers, catalog cloning, and overview KPIs. */
import fs from 'node:fs';
import path from 'node:path';

const dbPath = path.resolve(process.cwd(), './data/multistore-test.db');
process.env.SQLITE_PATH = dbPath;
process.env.SESSION_PASSWORD = process.env.SESSION_PASSWORD ?? '12345678901234567890123456789012';
for (const suffix of ['', '-wal', '-shm']) {
  try { fs.unlinkSync(dbPath + suffix); } catch { /* already absent */ }
}

import { closeDB, getDB } from '../src/lib/db/sqlite';
import { usersRepo } from '../src/lib/db/repositories/users.repo';
import { storesRepo } from '../src/lib/db/repositories/stores.repo';
import { membershipsRepo } from '../src/lib/db/repositories/memberships.repo';
import { categoriesRepo } from '../src/lib/db/repositories/categories.repo';
import { productsRepo } from '../src/lib/db/repositories/products.repo';
import { transfersRepo } from '../src/lib/db/repositories/transfers.repo';
import { multistoreRepo } from '../src/lib/db/repositories/multistore.repo';

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

async function main() {
  getDB();
  try {
    const manager = await usersRepo.create({ email: 'multi-mgr@example.com', name: 'Multi Manager', password: 'TestPass!123' });
    const branchAOnly = await usersRepo.create({ email: 'branch-a@example.com', name: 'Branch A Staff', password: 'TestPass!123' });
    const cashier = await usersRepo.create({ email: 'cashier-multi@example.com', name: 'Cashier', password: 'TestPass!123' });

    const storeA = storesRepo.create({ slug: 'branch-alpha', name: 'Branch Alpha', currency: 'USD' });
    const storeB = storesRepo.create({ slug: 'branch-beta', name: 'Branch Beta', currency: 'USD' });

    membershipsRepo.upsert(manager.id, storeA.id, 'MANAGER');
    membershipsRepo.upsert(manager.id, storeB.id, 'MANAGER');
    membershipsRepo.upsert(branchAOnly.id, storeA.id, 'INVENTORY');
    membershipsRepo.upsert(cashier.id, storeA.id, 'SALES_AGENT');
    membershipsRepo.upsert(cashier.id, storeB.id, 'SALES_AGENT');

    const parentCat = categoriesRepo.create(storeA.id, { name: 'Electronics' });
    const subCat = categoriesRepo.create(storeA.id, { name: 'Chargers', parentId: parentCat.id });

    const charger = productsRepo.create(storeA.id, {
      sku: 'USB-C-65W',
      name: '65W GaN Charger',
      categoryId: subCat.id,
      costCents: 1200,
      sellCents: 2900,
      stockQty: 20,
    });
    const cable = productsRepo.create(storeA.id, {
      sku: 'CABLE-2M',
      name: 'Braided USB-C Cable',
      categoryId: subCat.id,
      costCents: 400,
      sellCents: 1100,
      stockQty: 15,
    });

    // 1. Atomic transfer with auto-create missing SKU + category hierarchy
    const tr = transfersRepo.transferStock({
      fromStoreId: storeA.id,
      toStoreId: storeB.id,
      actorId: manager.id,
      note: 'Launch stock allocation',
      autoCreateMissing: true,
      lines: [{ fromProductId: charger.id, qty: 7 }],
    });
    assert(tr.totalQty === 7, 'transfer should record 7 units');
    assert(productsRepo.byId(storeA.id, charger.id)?.stockQty === 13, 'source stock should decrement to 13');
    const destChargers = productsRepo.list(storeB.id).filter((p) => p.sku === 'USB-C-65W');
    assert(destChargers.length === 1 && destChargers[0].stockQty === 7, 'destination product should be created with 7 units');
    assert(categoriesRepo.list(storeB.id).some((c) => c.name === 'Chargers' && c.parentId !== null), 'subcategory hierarchy should carry over');

    // 2. Inventory audits created in both stores
    assert(productsRepo.inventoryAudit(storeA.id, charger.id).length === 1, 'source inventory audit expected');
    assert(productsRepo.inventoryAudit(storeB.id, destChargers[0].id).length === 1, 'destination inventory audit expected');

    // 3. Unauthorized cross-store transfer rejected
    let unauthRejected = false;
    try {
      transfersRepo.transferStock({
        fromStoreId: storeA.id,
        toStoreId: storeB.id,
        actorId: branchAOnly.id,
        lines: [{ fromProductId: charger.id, qty: 2 }],
      });
    } catch {
      unauthRejected = true;
    }
    assert(unauthRejected, 'user without destination membership must not transfer stock');

    // 4. Insufficient stock rejected
    let oversellRejected = false;
    try {
      transfersRepo.transferStock({
        fromStoreId: storeA.id,
        toStoreId: storeB.id,
        actorId: manager.id,
        lines: [{ fromProductId: charger.id, qty: 99 }],
      });
    } catch {
      oversellRejected = true;
    }
    assert(oversellRejected, 'transferring more than available stock must fail');

    // 5. Append-only triggers enforced on stock_transfers
    let immutable = false;
    try {
      getDB().prepare('UPDATE stock_transfers SET note=? WHERE id=?').run('tampered', tr.id);
    } catch {
      immutable = true;
    }
    assert(immutable, 'stock transfers must be append-only');

    // 6. Clone products copies catalog with 0 stock and skips already-present SKUs
    const cloned = transfersRepo.cloneProducts({
      fromStoreId: storeA.id,
      toStoreId: storeB.id,
      actorId: manager.id,
      productIds: [charger.id, cable.id],
    });
    assert(cloned.createdCount === 1 && cloned.skippedCount === 1, 'clone should create missing SKU and skip existing SKU');
    const destCable = productsRepo.list(storeB.id).find((p) => p.sku === 'CABLE-2M');
    assert(destCable && destCable.stockQty === 0, 'cloned catalog items must start with 0 stock');

    // 7. Network stock lookup & permission-aware multistore overview
    const netMap = transfersRepo.networkStockForStore(storeA.id, [storeA.id, storeB.id]);
    assert(netMap.get('usb-c-65w')?.[0]?.stockQty === 7, 'network stock lookup should show Branch Beta qty 7');

    const mgrOverview = multistoreRepo.getOverview(manager.id, false);
    assert(mgrOverview.cards.length === 2, 'manager should see 2 stores');
    assert(mgrOverview.currencyTotals[0]?.todayProfitCents !== null, 'manager should see profit totals');

    const cashierOverview = multistoreRepo.getOverview(cashier.id, false);
    assert(cashierOverview.cards.length === 2, 'cashier should see 2 stores');
    assert(cashierOverview.cards.every((c) => c.todayProfitCents === null && c.cashBalanceCents === null), 'cashier must not see profit or finance balances');

    console.log('✓ multistore smoke test passed');
  } finally {
    closeDB();
    for (const suffix of ['', '-wal', '-shm']) {
      try { fs.unlinkSync(dbPath + suffix); } catch { /* already absent */ }
    }
  }
}

main().catch((error) => {
  console.error('✗ multistore smoke test failed:', error instanceof Error ? error.message : error);
  process.exit(1);
});
