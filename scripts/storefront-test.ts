/**
 * Isolated smoke test for storefronts.
 *
 * Covers the storefront invariants that matter commercially:
 *  - one storefront per store, unique public slug, verified-domain gating
 *  - public catalogue filtering (published only, never cost fields)
 *  - server-side pricing, shipping thresholds, and stock checks
 *  - manual and online order fulfilment → sale + stock + finance ledger
 *  - idempotent payment confirmation and idempotent order placement
 *  - cancellation, tenant isolation, RBAC, webhook signature verification
 */
import fs from 'node:fs';
import path from 'node:path';

const dbPath = path.resolve(process.cwd(), './data/storefront-test.db');
process.env.SQLITE_PATH = dbPath;
process.env.SESSION_PASSWORD = process.env.SESSION_PASSWORD ?? '12345678901234567890123456789012';
process.env.OPENPAY_WEBHOOK_SECRET = 'whsec_storefront_test';
process.env.OPENPAY_SECRET_KEY = 'sk_test_storefront';
process.env.OPENPAY_BASE_URL = 'https://api.openpay.test';
process.env.APP_URL = 'https://storepoint.test';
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
import {
  normalizeDomain,
  storefrontConfig,
  storefrontRepo,
} from '../src/lib/db/repositories/storefront.repo';
import { can, Permission } from '../src/lib/rbac';
import { computeWebhookSignature } from '@fiatden/openpay';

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

async function main() {
  getDB();
  try {
    // --- RBAC matrix ------------------------------------------------------
    assert(can(['ROOT_ADMIN'], Permission.StorefrontRead), 'root must read storefronts');
    assert(can(['ROOT_ADMIN'], Permission.StorefrontManage), 'root must manage storefronts');
    assert(can(['MANAGER'], Permission.StorefrontRead), 'managers must read storefronts');
    assert(can(['MANAGER'], Permission.StorefrontManage), 'managers must manage storefronts');
    for (const role of ['INVENTORY', 'SALES_AGENT', 'VIEWER'] as const) {
      assert(!can([role], Permission.StorefrontRead), `${role} must not read storefront settings`);
      assert(!can([role], Permission.StorefrontManage), `${role} must not change storefront settings`);
    }

    // --- Fixtures ---------------------------------------------------------
    const manager = await usersRepo.create({
      email: 'storefront-manager@example.com',
      name: 'Manager',
      password: 'TestPass!123',
    });
    const agent = await usersRepo.create({
      email: 'storefront-agent@example.com',
      name: 'Agent',
      password: 'TestPass!123',
    });
    const store = storesRepo.create({
      slug: 'my-shop',
      name: 'My Shop',
      currency: 'USD',
      brand: { accent: '#10b981', tagline: 'Fresh daily' },
    });
    const storeB = storesRepo.create({ slug: 'my_shop', name: 'Namesake Shop', currency: 'USD' });
    membershipsRepo.upsert(manager.id, store.id, 'MANAGER');
    membershipsRepo.upsert(agent.id, store.id, 'SALES_AGENT');

    const product = productsRepo.create(store.id, {
      sku: 'SF-1', name: 'Storefront Widget', costCents: 400, sellCents: 1000, stockQty: 10,
    });
    const hidden = productsRepo.create(store.id, {
      sku: 'SF-2', name: 'Hidden Widget', costCents: 100, sellCents: 500, stockQty: 5,
    });
    productsRepo.setOnlinePublished(store.id, hidden.id, false);

    // --- Provisioning -----------------------------------------------------
    const storefront = storefrontRepo.ensureForStore(store.id, manager.id);
    assert(storefront.storeId === store.id, 'storefront should belong to its store');
    assert(storefront.slug === 'my-shop', 'storefront slug should derive from the store slug');
    assert(storefront.status === 'draft', 'new storefronts start as drafts');
    assert(storefrontRepo.ensureForStore(store.id, manager.id).id === storefront.id, 'provisioning must be idempotent');

    const config = storefrontConfig(storefront, store.name);
    assert(config.theme.accent === '#10b981', 'storefront theme should inherit the store accent');
    assert(config.branding.tagline === 'Fresh daily', 'storefront branding should inherit the tagline');
    assert(config.payment.mode === 'manual', 'storefronts default to manual payments');
    assert(config.shipping.pickupEnabled === 1 && config.shipping.deliveryEnabled === 1, 'pickup and delivery default on');

    const namesake = storefrontRepo.ensureForStore(storeB.id, manager.id);
    assert(namesake.slug === 'my-shop-2', 'storefront slugs must be unique across stores');

    // --- Domains ----------------------------------------------------------
    assert(normalizeDomain('https://Shop.Example.com/') === 'shop.example.com', 'domains should be normalised');
    assert(normalizeDomain('not a domain') === null, 'invalid domains must be rejected');
    assert(storefrontRepo.publicBySlug('my-shop') === undefined, 'draft storefronts are not public');

    const withDomain = storefrontRepo.update(store.id, {
      domain: 'https://shop.example.com/',
      status: 'live',
      theme: { accent: '#0ea5e9', heroHeadline: 'Hello' },
    });
    assert(withDomain.domain === 'shop.example.com', 'custom domain should be stored as a host');
    assert(withDomain.domainStatus === 'unverified', 'a new domain starts unverified');
    assert(storefrontRepo.publicByDomain('shop.example.com') === undefined, 'unverified domains must not serve');

    storefrontRepo.update(store.id, { domainStatus: 'verified' });
    assert(storefrontRepo.publicBySlug('my-shop')?.id === storefront.id, 'live storefronts are public');
    assert(storefrontRepo.publicByDomain('shop.example.com')?.id === storefront.id, 'verified live domains should serve');

    // Slugs and domains are globally unique.
    expectThrow(
      () => storefrontRepo.update(storeB.id, { slug: 'my-shop' }),
      'duplicate storefront slugs must be rejected',
    );
    expectThrow(
      () => storefrontRepo.update(storeB.id, { slug: 'by-domain' }),
      'the proxy resolver address must be reserved',
    );
    expectThrow(
      () => storefrontRepo.update(storeB.id, { domain: 'shop.example.com' }),
      'duplicate storefront domains must be rejected',
    );

    // --- Public catalogue -------------------------------------------------
    const publicProducts = storefrontRepo.publicProducts(store.id);
    assert(publicProducts.length === 1 && publicProducts[0]!.id === product.id, 'unpublished products must be hidden');
    assert(!('costCents' in publicProducts[0]!), 'public products must never include cost');

    // --- Server-side totals + shipping ------------------------------------
    expectThrow(
      () => storefrontRepo.createOrder({
        storefrontId: storefront.id,
        customerName: 'Ada',
        customerEmail: 'ada@example.com',
        fulfillment: 'pickup',
        lines: [{ productId: hidden.id, qty: 1 }],
      }),
      'unpublished products cannot be ordered',
    );
    expectThrow(
      () => storefrontRepo.createOrder({
        storefrontId: storefront.id,
        customerName: 'Ada',
        customerEmail: 'ada@example.com',
        fulfillment: 'pickup',
        lines: [{ productId: product.id, qty: 99 }],
      }),
      'orders cannot exceed available stock',
    );

    const order = storefrontRepo.createOrder({
      storefrontId: storefront.id,
      customerName: 'Ada Lovelace',
      customerEmail: 'ada@example.com',
      fulfillment: 'pickup',
      lines: [{ productId: product.id, qty: 2 }],
      idempotencyKey: 'cart-1',
    });
    assert(order.order.subtotalCents === 2000, 'subtotal should use catalogue prices');
    assert(order.order.shippingCents === 0 && order.order.totalCents === 2000, 'pickup has no shipping');
    assert(order.order.currency === 'USD', 'orders use the store currency');
    assert(order.order.paymentMode === 'manual', 'orders snapshot the storefront payment mode');
    assert(order.items.length === 1 && order.items[0]!.lineTotalCents === 2000, 'order line snapshots price');

    const replay = storefrontRepo.createOrder({
      storefrontId: storefront.id,
      customerName: 'Ada Lovelace',
      customerEmail: 'ada@example.com',
      fulfillment: 'pickup',
      lines: [{ productId: product.id, qty: 2 }],
      idempotencyKey: 'cart-1',
    });
    assert(replay.order.id === order.order.id, 'the same idempotency key must return the same order');
    assert(
      getDB().prepare<[], { count: number }>('SELECT COUNT(*) AS count FROM storefront_orders').get()!.count === 1,
      'idempotent checkout must not create a second order',
    );

    storefrontRepo.update(store.id, {
      shipping: { flatRateCents: 250, freeDeliveryOverCents: 3000 },
    });
    expectThrow(
      () => storefrontRepo.createOrder({
        storefrontId: storefront.id,
        customerName: 'Ada Lovelace',
        customerEmail: 'ada@example.com',
        fulfillment: 'delivery',
        lines: [{ productId: product.id, qty: 1 }],
      }),
      'delivery requires an address',
    );
    const delivery = storefrontRepo.createOrder({
      storefrontId: storefront.id,
      customerName: 'Ada Lovelace',
      customerEmail: 'ada@example.com',
      fulfillment: 'delivery',
      shippingAddress: '12 Analytical Engine Way',
      lines: [{ productId: product.id, qty: 1 }],
    });
    assert(delivery.order.shippingCents === 250, 'flat delivery rate should be added');
    assert(delivery.order.totalCents === 1250, 'delivery total should include shipping');
    const freeDelivery = storefrontRepo.createOrder({
      storefrontId: storefront.id,
      customerName: 'Ada Lovelace',
      customerEmail: 'ada@example.com',
      fulfillment: 'delivery',
      shippingAddress: '12 Analytical Engine Way',
      lines: [{ productId: product.id, qty: 3 }],
    });
    assert(freeDelivery.order.shippingCents === 0, 'free-delivery threshold should waive the rate');

    // --- Manual payment → sale + stock + ledger ---------------------------
    const stockBefore = productsRepo.byId(store.id, product.id)!.stockQty;
    const cashBefore = financeRepo
      .listAccounts(store.id)
      .find((account) => account.kind === 'cash')?.balanceCents ?? 0;

    const paid = storefrontRepo.markPaid({ orderId: order.order.id, actorId: manager.id });
    assert(paid.status === 'paid' && paid.paymentStatus === 'paid', 'manual order should be marked paid');
    assert(!!paid.saleId, 'paid order should link to a sale');
    const sale = salesRepo.byId(store.id, paid.saleId!)!;
    assert(sale.totalCents === order.order.totalCents, 'sale total should equal the order total');
    assert(sale.paymentMethod === 'cash', 'manual orders settle as cash sales');
    assert(productsRepo.byId(store.id, product.id)!.stockQty === stockBefore - 2, 'paid order should decrement stock');
    const cashAfter = financeRepo
      .listAccounts(store.id)
      .find((account) => account.kind === 'cash')!.balanceCents;
    assert(cashAfter === cashBefore + order.order.totalCents, 'paid order should credit the cash ledger account');

    const again = storefrontRepo.markPaid({ orderId: order.order.id, actorId: manager.id });
    assert(again.saleId === paid.saleId, 'payment confirmation must be idempotent');
    assert(
      productsRepo.byId(store.id, product.id)!.stockQty === stockBefore - 2,
      'idempotent confirmation must not decrement stock twice',
    );
    assert(
      financeRepo.listAccounts(store.id).find((account) => account.kind === 'cash')!.balanceCents === cashAfter,
      'idempotent confirmation must not post the sale twice',
    );

    // --- Online payment → mobile/online POS account -----------------------
    storefrontRepo.update(store.id, { payment: { mode: 'online' } });
    const onlineOrder = storefrontRepo.createOrder({
      storefrontId: storefront.id,
      customerName: 'Grace Hopper',
      customerEmail: 'grace@example.com',
      fulfillment: 'pickup',
      lines: [{ productId: product.id, qty: 1 }],
    });
    assert(onlineOrder.order.paymentMode === 'online', 'orders snapshot online payment mode');
    const mobileBefore = financeRepo
      .listAccounts(store.id)
      .find((account) => account.kind === 'mobile')?.balanceCents ?? 0;
    const onlinePaid = storefrontRepo.markPaid({
      orderId: onlineOrder.order.id,
      actorId: manager.id,
      paymentReference: 'chg_test_123',
    });
    assert(onlinePaid.paymentReference === 'chg_test_123', 'charge reference should be stored');
    assert(salesRepo.byId(store.id, onlinePaid.saleId!)!.paymentMethod === 'mobile', 'online orders settle as mobile/online sales');
    assert(
      financeRepo.listAccounts(store.id).find((account) => account.kind === 'mobile')!.balanceCents ===
        mobileBefore + onlineOrder.order.totalCents,
      'online payment should credit the mobile/online POS account',
    );
    assert(
      storefrontRepo.orderByAnyPaymentReference('chg_test_123')?.id === onlineOrder.order.id,
      'charge references should resolve to their order',
    );

    // --- Cancellation -----------------------------------------------------
    const cancelled = storefrontRepo.createOrder({
      storefrontId: storefront.id,
      customerName: 'Cancelled Customer',
      customerEmail: 'cancel@example.com',
      fulfillment: 'pickup',
      lines: [{ productId: product.id, qty: 1 }],
    });
    storefrontRepo.cancelOrder(store.id, cancelled.order.id);
    expectThrow(
      () => storefrontRepo.markPaid({ orderId: cancelled.order.id, actorId: manager.id }),
      'cancelled orders cannot be paid',
    );
    expectThrow(
      () => storefrontRepo.cancelOrder(store.id, order.order.id),
      'paid orders cannot be cancelled',
    );

    // --- Tenant isolation -------------------------------------------------
    assert(storefrontRepo.publicProducts(storeB.id).length === 0, 'products must not leak across stores');
    assert(
      storefrontRepo.orderByNumber(namesake.id, order.order.number) === undefined,
      'orders must be scoped to their storefront',
    );
    expectThrow(
      () => storefrontRepo.cancelOrder(storeB.id, cancelled.order.id),
      'orders cannot be cancelled from another store',
    );

    // --- Webhook signature verification ----------------------------------
    const { verifyOpenPayWebhook, webhookOrderHints } = await import('../src/lib/payments/openpay');
    const rawBody = JSON.stringify({
      id: 'evt_1',
      type: 'charge.success',
      created_at: new Date().toISOString(),
      data: {
        reference: 'chg_test_123',
        status: 'success',
        metadata: {
          storefrontOrderId: onlineOrder.order.id,
          storefrontOrderNumber: onlineOrder.order.number,
        },
      },
    });
    const validSignature = computeWebhookSignature('whsec_storefront_test', rawBody);
    assert(
      verifyOpenPayWebhook(rawBody, validSignature, null)?.type === 'charge.success',
      'a valid OpenPay signature should verify',
    );
    assert(
      verifyOpenPayWebhook(rawBody, 'deadbeef', null) === null,
      'an invalid OpenPay signature must be rejected',
    );
    const hints = webhookOrderHints({
      reference: 'chg_test_123',
      metadata: { storefrontOrderId: onlineOrder.order.id },
    });
    assert(hints.reference === 'chg_test_123', 'webhook hints should expose the charge reference');
    assert(hints.orderId === onlineOrder.order.id, 'webhook hints should expose the order id');

    // --- Outbox + settings persistence -----------------------------------
    const collections = new Set(
      (getDB().prepare<[], { collection: string }>('SELECT DISTINCT collection FROM outbox').all() as Array<{ collection: string }>)
        .map((row) => row.collection),
    );
    for (const collection of ['Storefront', 'StorefrontOrder', 'StorefrontOrderItem', 'Product']) {
      assert(collections.has(collection), `sync outbox should include ${collection}`);
    }

    const reloaded = storefrontRepo.byStoreId(store.id)!;
    const reloadedConfig = storefrontConfig(reloaded, store.name);
    assert(reloadedConfig.theme.accent === '#0ea5e9', 'theme settings should persist');
    assert(reloadedConfig.shipping.flatRateCents === 250, 'shipping settings should persist');
    assert(reloadedConfig.payment.mode === 'online', 'payment settings should persist');
    assert(reloaded.status === 'live' && reloaded.domainStatus === 'verified', 'status and verification should persist');

    // --- Audit trail (via actions is out of scope here) -------------------
    const agentOrders = storefrontRepo.listOrders(store.id);
    assert(agentOrders.length === 5, 'all orders should be listed for the store');
    assert(agentOrders.every((row) => row.storeId === store.id), 'order listing must be store-scoped');

    console.log('✅ storefront test passed');
  } finally {
    closeDB();
    for (const suffix of ['', '-wal', '-shm']) {
      try { fs.unlinkSync(dbPath + suffix); } catch { /* already absent */ }
    }
  }
}

main().catch((error) => {
  console.error('❌ storefront test failed:', error instanceof Error ? error.message : error);
  process.exit(1);
});
