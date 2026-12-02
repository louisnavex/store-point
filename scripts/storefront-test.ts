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
const uploadDir = path.resolve(process.cwd(), './data/storefront-test-uploads');
process.env.SQLITE_PATH = dbPath;
process.env.UPLOAD_DIR = uploadDir;
process.env.SESSION_PASSWORD = process.env.SESSION_PASSWORD ?? '12345678901234567890123456789012';
process.env.OPENPAY_WEBHOOK_SECRET = 'whsec_storefront_test';
process.env.OPENPAY_SECRET_KEY = 'sk_test_storefront';
process.env.OPENPAY_BASE_URL = 'https://api.openpay.test';
process.env.APP_URL = 'https://storepoint.test';
for (const suffix of ['', '-wal', '-shm']) {
  try { fs.unlinkSync(dbPath + suffix); } catch { /* already absent */ }
}
try { fs.rmSync(uploadDir, { recursive: true, force: true }); } catch { /* already absent */ }

import { closeDB, getDB } from '../src/lib/db/sqlite';
import { usersRepo } from '../src/lib/db/repositories/users.repo';
import { storesRepo } from '../src/lib/db/repositories/stores.repo';
import { membershipsRepo } from '../src/lib/db/repositories/memberships.repo';
import { productsRepo } from '../src/lib/db/repositories/products.repo';
import { categoriesRepo } from '../src/lib/db/repositories/categories.repo';
import { salesRepo } from '../src/lib/db/repositories/sales.repo';
import { customersRepo } from '../src/lib/db/repositories/customers.repo';
import { financeRepo } from '../src/lib/db/repositories/finance.repo';
import {
  normalizeDomain,
  storefrontConfig,
  storefrontRepo,
} from '../src/lib/db/repositories/storefront.repo';
import {
  hasValidImageSignature,
  mediaAssetUrl,
  mediaRepo,
} from '../src/lib/db/repositories/media.repo';
import {
  readAttachmentBytes,
  sweepOrphanedAttachments,
  writeAttachmentBytes,
} from '../src/lib/messaging/attachments';
import { can, Permission } from '../src/lib/rbac';
import { searchProducts } from '../src/lib/storefront/search';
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
    assert(can(['ROOT_ADMIN'], Permission.StorefrontInquiriesDelete), 'root must delete inquiries');
    assert(can(['MANAGER'], Permission.StorefrontRead), 'managers must read storefronts');
    assert(can(['MANAGER'], Permission.StorefrontManage), 'managers must manage storefronts');
    assert(can(['MANAGER'], Permission.StorefrontProductsManage), 'managers must manage storefront products');
    assert(can(['MANAGER'], Permission.StorefrontOrdersManage), 'managers must manage storefront orders');
    assert(can(['MANAGER'], Permission.StorefrontPromotionsManage), 'managers must manage storefront promotions');
    assert(can(['MANAGER'], Permission.StorefrontInquiriesRead), 'managers must read storefront inquiries');
    assert(can(['MANAGER'], Permission.StorefrontInquiriesManage), 'managers must triage storefront inquiries');
    assert(can(['MANAGER'], Permission.StorefrontInquiriesDelete), 'managers must delete storefront inquiries');

    for (const role of ['INVENTORY', 'SALES_AGENT', 'VIEWER'] as const) {
      assert(!can([role], Permission.StorefrontRead), `${role} must not read storefront settings`);
      assert(!can([role], Permission.StorefrontManage), `${role} must not change storefront settings`);
      assert(!can([role], Permission.StorefrontPromotionsManage), `${role} must not manage promotions`);
      assert(!can([role], Permission.StorefrontInquiriesDelete), `${role} must not delete customer inquiries`);
    }

    assert(can(['INVENTORY'], Permission.StorefrontProductsManage), 'inventory staff should manage online catalogue listings');
    assert(!can(['INVENTORY'], Permission.StorefrontOrdersManage), 'inventory staff must not manage orders');
    assert(!can(['INVENTORY'], Permission.StorefrontInquiriesRead), 'inventory staff must not read inquiries');

    assert(can(['SALES_AGENT'], Permission.StorefrontOrdersManage), 'sales agents must process online orders');
    assert(can(['SALES_AGENT'], Permission.StorefrontInquiriesRead), 'sales agents must read customer inquiries');
    assert(can(['SALES_AGENT'], Permission.StorefrontInquiriesManage), 'sales agents must triage customer inquiries');
    assert(!can(['SALES_AGENT'], Permission.StorefrontProductsManage), 'sales agents must not alter storefront listings');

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

    const category = categoriesRepo.create(store.id, {
      name: 'Widgets', description: 'Everything widget-shaped',
    });
    expectThrow(
      () => categoriesRepo.create(store.id, { name: 'widgets' }),
      'category names must be unique per store, ignoring case',
    );
    assert(categoriesRepo.byId(storeB.id, category.id) === undefined, 'categories must not leak across stores');

    const product = productsRepo.create(store.id, {
      sku: 'SF-1', name: 'Storefront Widget', categoryId: category.id,
      costCents: 400, sellCents: 1000, stockQty: 10,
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
    assert(withDomain.domainVerificationToken.startsWith('storepoint-verify='), 'a domain token should be issued');
    assert(storefrontRepo.publicByDomain('shop.example.com') === undefined, 'unverified domains must not serve');

    const { checkDomainTxt } = await import('../src/lib/storefront/domain-verification');
    const token = withDomain.domainVerificationToken;
    assert(
      (await checkDomainTxt('shop.example.com', token, async () => [[token]])).verified,
      'a matching TXT record should verify domain ownership',
    );
    assert(
      !(await checkDomainTxt('shop.example.com', token, async () => [['storepoint-verify=wrong']])).verified,
      'a non-matching TXT record must not verify the domain',
    );
    const missingRecord = await checkDomainTxt('shop.example.com', token, async () => {
      const error = new Error('no record') as NodeJS.ErrnoException;
      error.code = 'ENODATA';
      throw error;
    });
    assert(!missingRecord.verified && !!missingRecord.error, 'missing DNS records should report a retryable error');

    const checked = storefrontRepo.recordDomainCheck(store.id, true);
    assert(checked.domainStatus === 'verified', 'a successful DNS check should verify the domain');
    assert(!!checked.domainVerifiedAt && !!checked.domainLastCheckedAt, 'verification timestamps should be retained');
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
    assert(publicProducts[0]!.priceCents === 1000, 'public price should default to the catalogue price');
    assert(publicProducts[0]!.availableQty === 10, 'available stock should start at on-hand stock');
    assert(publicProducts[0]!.images.length === 0, 'products without media should have no images');
    assert(publicProducts[0]!.categoryId === category.id, 'public products should expose their category id');
    assert(publicProducts[0]!.categoryName === 'Widgets', 'public products should expose the category name');
    assert(
      categoriesRepo.list(store.id).find((row) => row.id === category.id)?.productCount === 1,
      'category counts should include assigned products',
    );

    // Per-product storefront price override, compare-at pricing, + 6-photo media gallery + container UPLOAD_DIR.
    const pngSignatureBytes = Buffer.from([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
    ]);
    assert(hasValidImageSignature(pngSignatureBytes, 'image/png'), 'valid PNG magic bytes must pass');
    assert(!hasValidImageSignature(Buffer.from('not-an-image-at-all'), 'image/png'), 'invalid PNG bytes must fail');

    const mediaProduct = productsRepo.create(store.id, {
      sku: 'SF-3', name: 'Media Widget', costCents: 100, sellCents: 700, stockQty: 4,
    });
    const mediaId = 'media-prod-1';
    const mediaStorageKey = writeAttachmentBytes(store.id, mediaId, pngSignatureBytes);
    const createdAsset = mediaRepo.create({
      id: mediaId,
      storeId: store.id,
      ownerType: 'product',
      ownerId: mediaProduct.id,
      mimeType: 'image/png',
      fileName: 'widget.png',
      byteSize: pngSignatureBytes.byteLength,
      width: 640,
      height: 640,
      storageKey: mediaStorageKey,
      createdBy: manager.id,
    });
    assert(mediaRepo.byIdForStore(store.id, createdAsset.id)?.storageKey === mediaStorageKey, 'media metadata should persist');
    const readBack = readAttachmentBytes(mediaStorageKey);
    assert(!!readBack && readBack.equals(pngSignatureBytes), 'media bytes should stream from UPLOAD_DIR');

    const sixImages = [
      mediaAssetUrl(createdAsset.id),
      'data:image/png;base64,iVBORw0KGgo=1',
      'data:image/png;base64,iVBORw0KGgo=2',
      'data:image/png;base64,iVBORw0KGgo=3',
      'data:image/png;base64,iVBORw0KGgo=4',
      'data:image/png;base64,iVBORw0KGgo=5',
      'data:image/png;base64,iVBORw0KGgo=6-dropped',
    ];
    storefrontRepo.updateStorefrontProduct(store.id, mediaProduct.id, {
      onlinePriceCents: 900,
      onlineCompareAtCents: 1200,
      images: sixImages,
    });
    const mediaListing = storefrontRepo.publicProducts(store.id).find((row) => row.id === mediaProduct.id);
    assert(mediaListing?.priceCents === 900, 'online price overrides should be used on the storefront');
    assert(mediaListing?.compareAtPriceCents === 1200, 'compare-at price should expose publicly when higher than price');
    assert(mediaListing?.images.length === 6, 'storefront product galleries should retain up to 6 photos');

    // Compare-at prices <= effective price must be suppressed cleanly.
    storefrontRepo.updateStorefrontProduct(store.id, mediaProduct.id, {
      onlinePriceCents: 900,
      onlineCompareAtCents: 900,
      images: sixImages,
    });
    assert(
      storefrontRepo.publicProducts(store.id).find((row) => row.id === mediaProduct.id)?.compareAtPriceCents === null,
      'compare-at price equal to sell price must not advertise a fake discount',
    );
    storefrontRepo.updateStorefrontProduct(store.id, mediaProduct.id, {
      onlinePriceCents: 900,
      onlineCompareAtCents: 1200,
      images: sixImages,
    });

    // Logo / hero assets & orphan GC sweep.
    const orphanAssetId = 'media-hero-orphan';
    const orphanKey = writeAttachmentBytes(store.id, orphanAssetId, pngSignatureBytes);
    mediaRepo.create({
      id: orphanAssetId,
      storeId: store.id,
      ownerType: 'storefront_hero',
      ownerId: storefront.id,
      mimeType: 'image/png',
      fileName: 'hero.png',
      byteSize: pngSignatureBytes.byteLength,
      width: 1200,
      height: 600,
      storageKey: orphanKey,
      createdBy: manager.id,
    });
    assert(mediaRepo.referencedStorageKeys().has(orphanKey), 'live asset key must be protected from GC');
    mediaRepo.softDelete(store.id, orphanAssetId);
    assert(!mediaRepo.referencedStorageKeys().has(orphanKey), 'soft-deleted asset key must become eligible for GC');
    const gcReport = sweepOrphanedAttachments(mediaRepo.referencedStorageKeys(), { tmpMaxAgeMs: 0 });
    assert(gcReport.deleted >= 1, 'orphan sweep should reclaim unreferenced disk files');
    assert(mediaRepo.referencedStorageKeys().has(mediaStorageKey), 'live product media must survive GC');

    // Featured merchandising is a public listing flag and does not affect stock.
    storefrontRepo.setProductFeatured(store.id, mediaProduct.id, true);
    const featuredListing = storefrontRepo.publicProducts(store.id).find((row) => row.id === mediaProduct.id);
    assert(featuredListing?.featured === 1, 'featured products should be exposed to the storefront');
    assert(
      storefrontRepo.publicProducts(store.id)[0]?.id === mediaProduct.id,
      'featured products should sort ahead of the rest of the catalogue',
    );
    storefrontRepo.setProductFeatured(store.id, mediaProduct.id, false);
    assert(
      storefrontRepo.publicProducts(store.id).find((row) => row.id === mediaProduct.id)?.featured === 0,
      'featured products can be unfeatured',
    );

    // Typo-tolerant search across names, SKUs, and descriptions.
    const catalogue = [
      { name: 'Ceramic Mug', sku: 'MUG-1', description: 'Handmade stoneware' },
      { name: 'Linen Apron', sku: 'APR-2', description: 'Washed linen for the kitchen' },
      { name: 'Café Blend', sku: 'COF-3', description: 'Medium roast coffee' },
    ];
    assert(searchProducts(catalogue, 'mug')[0]!.sku === 'MUG-1', 'search should match product names');
    assert(searchProducts(catalogue, 'mugg')[0]!.sku === 'MUG-1', 'search should tolerate small typos');
    assert(searchProducts(catalogue, 'APR-2')[0]!.sku === 'APR-2', 'search should match SKUs');
    assert(searchProducts(catalogue, 'stoneware')[0]!.sku === 'MUG-1', 'search should match descriptions');
    assert(searchProducts(catalogue, 'cafe')[0]!.sku === 'COF-3', 'search should ignore accents');
    assert(searchProducts(catalogue, '   ').length === 3, 'a blank search should return the catalogue');
    assert(searchProducts(catalogue, 'zzzz').length === 0, 'unmatched searches should return nothing');
    assert(
      searchProducts(catalogue, 'blue mug').length === 0,
      'every search word must match the same product',
    );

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

    // --- Expiring stock reservations --------------------------------------
    const available = () => storefrontRepo.publicProducts(store.id).find((row) => row.id === product.id)!.availableQty;
    assert(available() === 8, 'a pending order should hold stock without changing on-hand quantity');
    assert(productsRepo.byId(store.id, product.id)!.stockQty === 10, 'holds must not decrement physical stock');
    expectThrow(
      () => storefrontRepo.createOrder({
        storefrontId: storefront.id,
        customerName: 'Oversell Customer',
        customerEmail: 'oversell@example.com',
        fulfillment: 'pickup',
        lines: [{ productId: product.id, qty: 9 }],
      }),
      'holds must prevent selling more than is available',
    );

    const holdOrder = storefrontRepo.createOrder({
      storefrontId: storefront.id,
      customerName: 'Hold Customer',
      customerEmail: 'hold@example.com',
      fulfillment: 'pickup',
      lines: [{ productId: product.id, qty: 1 }],
    });
    assert(available() === 7, 'each pending order should hold its lines');
    storefrontRepo.cancelOrder(store.id, holdOrder.order.id);
    assert(available() === 8, 'cancelling an unpaid order must release its hold');

    const expiring = storefrontRepo.createOrder({
      storefrontId: storefront.id,
      customerName: 'Expiry Customer',
      customerEmail: 'expiry@example.com',
      fulfillment: 'pickup',
      lines: [{ productId: product.id, qty: 2 }],
    });
    assert(available() === 6, 'the expiring hold should reduce availability');
    getDB()
      .prepare('UPDATE storefront_stock_reservations SET expiresAt=? WHERE orderId=?')
      .run('2000-01-01T00:00:00.000Z', expiring.order.id);
    storefrontRepo.sweepReservations(store.id);
    assert(available() === 8, 'expired holds must release stock automatically');
    assert(
      storefrontRepo.activeReservations(expiring.order.id).every((reservation) => reservation.status === 'expired'),
      'the sweep should mark expired holds',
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
    assert(!!sale.customerId, 'paid storefront order should link to a CRM customer record');
    const adaCustomer = customersRepo.byId(store.id, sale.customerId!);
    assert(adaCustomer?.email === 'ada@example.com', 'auto-created CRM customer should store lowercase email');
    assert(productsRepo.byId(store.id, product.id)!.stockQty === stockBefore - 2, 'paid order should decrement stock');
    const cashAfter = financeRepo
      .listAccounts(store.id)
      .find((account) => account.kind === 'cash')!.balanceCents;
    assert(cashAfter === cashBefore + order.order.totalCents, 'paid order should credit the cash ledger account');

    const fulfilled = storefrontRepo.fulfillOrder(store.id, paid.id, {
      trackingNumber: 'TRK-1',
      trackingUrl: 'https://track.example/TRK-1',
    });
    assert(!!fulfilled.fulfilledAt, 'a paid order can be fulfilled');
    assert(fulfilled.trackingNumber === 'TRK-1', 'tracking details should persist');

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
      // Uses the storefront price override to prove channel pricing reaches
      // the sale and ledger, not just the order.
      lines: [{ productId: mediaProduct.id, qty: 1 }],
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
    assert(onlinePaid.totalCents === 900, 'the order should use the storefront price override');
    assert(
      salesRepo.byId(store.id, onlinePaid.saleId!)!.totalCents === 900,
      'the recorded sale must match the storefront price override',
    );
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
    expectThrow(
      () => storefrontRepo.fulfillOrder(store.id, cancelled.order.id, {}),
      'only paid orders can be fulfilled',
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

    // --- Promo coupons + ledger integration + self-service order lookup ---
    const coupon = storefrontRepo.createCoupon(store.id, storefront.id, {
      code: 'SAVE10',
      description: '10% off orders $5+',
      discountType: 'percent',
      discountValue: 10,
      minOrderCents: 500,
      maxUses: 2,
    });
    assert(coupon.code === 'SAVE10', 'coupon code should normalize to uppercase');
    const validCheck = storefrontRepo.validateCoupon(storefront.id, 'save10', 1000);
    assert(validCheck.valid && validCheck.discountCents === 100, 'percent coupon should compute discount');
    const minSpendFail = storefrontRepo.validateCoupon(storefront.id, 'SAVE10', 400);
    assert(!minSpendFail.valid, 'coupon should enforce minimum order amount');

    const expiredCoupon = storefrontRepo.createCoupon(store.id, storefront.id, {
      code: 'OLD20',
      discountType: 'fixed',
      discountValue: 200,
      expiresAt: '2000-01-01T00:00:00.000Z',
    });
    assert(!storefrontRepo.validateCoupon(storefront.id, expiredCoupon.code, 1000).valid, 'expired coupons must fail');

    const promoOrder = storefrontRepo.createOrder({
      storefrontId: storefront.id,
      customerName: 'Promo Buyer',
      customerEmail: 'promo@example.com',
      fulfillment: 'pickup',
      lines: [{ productId: product.id, qty: 1 }],
      couponCode: 'save10',
    });
    assert(promoOrder.order.discountCents === 100, 'promo discount should persist on order');
    assert(promoOrder.order.totalCents === 900, 'promo discount should reduce order total');
    assert(
      storefrontRepo.listCoupons(store.id).find((c) => c.id === coupon.id)?.usedCount === 1,
      'creating an order with a promo must increment usedCount',
    );
    storefrontRepo.cancelOrder(store.id, promoOrder.order.id);
    assert(
      storefrontRepo.listCoupons(store.id).find((c) => c.id === coupon.id)?.usedCount === 0,
      'cancelling a promo order must release usedCount',
    );

    const promoPaidOrder = storefrontRepo.createOrder({
      storefrontId: storefront.id,
      customerName: 'Promo Paid Buyer',
      customerEmail: 'PromoPaid@Example.com',
      fulfillment: 'pickup',
      lines: [{ productId: product.id, qty: 2 }],
      couponCode: 'SAVE10',
    });
    assert(promoPaidOrder.order.discountCents === 200 && promoPaidOrder.order.totalCents === 1800, 'promo order math should match');
    const paidWithPromo = storefrontRepo.markPaid({
      orderId: promoPaidOrder.order.id,
      actorId: manager.id,
      paymentReference: 'chg_promo_123',
    });
    const promoSale = salesRepo.byId(store.id, paidWithPromo.saleId!)!;
    assert(promoSale.discountCents === 200, 'sale must record promo discountCents');
    assert(promoSale.totalCents === 1800, 'sale total must match discounted storefront order total');

    // Customer self-service order lookup requires matching order number + email.
    assert(
      storefrontRepo.lookupCustomerOrder(storefront.id, promoPaidOrder.order.number.toLowerCase(), 'promopaid@example.com')?.id ===
        promoPaidOrder.order.id,
      'customer order lookup should succeed case-insensitively when email matches',
    );
    assert(
      storefrontRepo.lookupCustomerOrder(storefront.id, promoPaidOrder.order.number, 'wrong@example.com') === undefined,
      'customer order lookup must reject mismatched emails',
    );

    // Repeat order from existing customer email must reuse the same CRM customer record.
    const paidDelivery = storefrontRepo.markPaid({ orderId: delivery.order.id, actorId: manager.id });
    const deliverySale = salesRepo.byId(store.id, paidDelivery.saleId!)!;
    assert(
      deliverySale.customerId === adaCustomer!.id,
      'repeat storefront orders from the same email must reuse the existing CRM customer',
    );
    assert(
      customersRepo.list(store.id).filter((c) => c.email === 'ada@example.com').length === 1,
      'repeat orders must not create duplicate CRM customer rows',
    );

    const analytics = storefrontRepo.analytics(store.id);
    assert(analytics.paid === 4, 'analytics should count all paid orders');
    assert(analytics.fulfilled === 1, 'analytics should count fulfilled orders');
    assert(
      analytics.totalRevenueCents === 2000 + 900 + 1800 + 1250,
      'analytics revenue should sum paid order totals',
    );

    // --- Customer inquiries create / triage / soft-delete ----------------
    const inquiry = storefrontRepo.createContact({
      storeId: store.id,
      storefrontId: storefront.id,
      customerName: 'Sam Shopper',
      customerEmail: 'sam@example.com',
      customerPhone: '+15551234',
      subject: 'Bulk quote',
      message: 'Do you offer volume pricing?',
    });
    assert(inquiry.status === 'unread', 'new customer inquiries should start unread');
    assert(storefrontRepo.listContacts(store.id).some((c) => c.id === inquiry.id), 'new inquiry should list in store inbox');
    const updatedInquiry = storefrontRepo.updateContactStatus(store.id, inquiry.id, 'replied');
    assert(updatedInquiry?.status === 'replied', 'inquiry status should update to replied');
    assert(
      storefrontRepo.deleteContact(storeB.id, inquiry.id) === undefined,
      'other stores must not delete another store inquiry',
    );
    const deletedInquiry = storefrontRepo.deleteContact(store.id, inquiry.id);
    assert(!!deletedInquiry?.deletedAt, 'deleteContact should soft-delete inquiry');
    assert(
      !storefrontRepo.listContacts(store.id).some((c) => c.id === inquiry.id),
      'soft-deleted inquiries must disappear from the inbox',
    );

    // --- Outbox + settings persistence -----------------------------------
    const collections = new Set(
      (getDB().prepare<[], { collection: string }>('SELECT DISTINCT collection FROM outbox').all() as Array<{ collection: string }>)
        .map((row) => row.collection),
    );
    for (const collection of [
      'Storefront',
      'StorefrontOrder',
      'StorefrontOrderItem',
      'StorefrontCoupon',
      'StorefrontContact',
      'Customer',
      'MediaAsset',
      'Product',
      'ProductCategory',
    ]) {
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
    assert(agentOrders.length === 9, 'all orders should be listed for the store');
    assert(agentOrders.every((row) => row.storeId === store.id), 'order listing must be store-scoped');

    console.log('✅ storefront test passed');
  } finally {
    closeDB();
    for (const suffix of ['', '-wal', '-shm']) {
      try { fs.unlinkSync(dbPath + suffix); } catch { /* already absent */ }
    }
    try { fs.rmSync(uploadDir, { recursive: true, force: true }); } catch { /* already absent */ }
  }
}

main().catch((error) => {
  console.error('❌ storefront test failed:', error instanceof Error ? error.message : error);
  process.exit(1);
});
