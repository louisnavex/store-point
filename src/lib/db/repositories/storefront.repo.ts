// Storefront repo — the public, customer-facing channel for one store.
//
// One storefront per store. It owns the storefront's identity (slug, custom
// domain, theme, white-label branding), its payment/shipping settings, the
// online product listing, and customer orders. Customer-facing reads return
// only public product fields: cost prices never leave the tenant boundary.
//
// A paid order becomes a normal sale through salesRepo.checkout in the SAME
// transaction, so stock and the finance ledger stay consistent with in-store
// sales. Payment confirmation itself is idempotent per order.

import type { Database as DB } from 'better-sqlite3';
import { getDB } from '../sqlite';
import {
  nowISO,
  type CouponDiscountType,
  type Customer,
  type PaymentMethod,
  type Product,
  type ProductVariant,
  type PublicProductVariant,
  type PublicStorefrontProduct,
  type Storefront,
  type StorefrontBranding,
  type StorefrontContact,
  type StorefrontCoupon,
  type StorefrontOrder,
  type StorefrontOrderItem,
  type StorefrontPayment,
  type StorefrontSeo,
  type StorefrontShipping,
  type StorefrontTheme,
} from '../../types';
import { newId } from '../../ids';
import { writeTx } from './_tx';
import { salesRepo } from './sales.repo';
import { productsRepo } from './products.repo';
import { newDomainVerificationToken } from '../../storefront/domain-verification';

export interface StorefrontConfig {
  theme: StorefrontTheme;
  branding: StorefrontBranding;
  payment: StorefrontPayment;
  shipping: StorefrontShipping;
  seo: StorefrontSeo;
}

function slugify(value: string): string {
  return value
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
}

/** Accepts a hostname (optionally with a URL) and returns a bare lowercase host. */
export function normalizeDomain(value: string | null | undefined): string | null {
  if (!value) return null;
  const raw = value.trim().toLowerCase();
  if (!raw) return null;
  let host = raw;
  try {
    if (host.includes('://')) host = new URL(host).host;
  } catch {
    return null;
  }
  host = host.split('/')[0]?.split(':')[0] ?? '';
  host = host.replace(/\.$/, '');
  if (!host) return null;
  // Hostnames only — no wildcards, paths, spaces, or credentials.
  if (!/^(?=.{1,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(host)) {
    return null;
  }
  return host;
}

export function defaultTheme(storeName: string, accent = '#0ea5e9'): StorefrontTheme {
  return {
    mode: 'light',
    accent,
    font: 'sans',
    layout: 'grid',
    heroHeadline: `${storeName} — shop online`,
    heroSubhead: 'Order for pickup or delivery. Secure checkout, same stock as the shop.',
    bannerText: '',
    heroImageUrl: '',
  };
}

export function defaultBranding(storeName: string, tagline = '', logoDataUrl = ''): StorefrontBranding {
  return {
    displayName: storeName,
    tagline,
    logoDataUrl,
    whiteLabel: 0,
    footerText: '',
    supportEmail: '',
    supportPhone: '',
  };
}

export function defaultPayment(currency: string): StorefrontPayment {
  return {
    // Manual mode works without any payment keys: staff collect on delivery or
    // in store and mark the order paid from the storefront admin screen.
    mode: 'manual',
    currency,
    merchantId: '',
    publicKey: '',
    providerPreference: '',
    // Checkout-start holds: long enough for a hosted payment, short enough that
    // abandoned carts release stock quickly (same range as Shopify/Stripe
    // checkout sessions).
    inventoryHoldMinutes: 30,
  };
}

export function defaultShipping(): StorefrontShipping {
  return {
    deliveryEnabled: 1,
    pickupEnabled: 1,
    flatRateCents: 0,
    freeDeliveryOverCents: 0,
    note: '',
  };
}

export function defaultSeo(storeName: string): StorefrontSeo {
  return {
    title: `${storeName} — online store`,
    description: `Shop ${storeName} online.`,
  };
}

function parseJson<T>(raw: string, fallback: T): T {
  try {
    const parsed = JSON.parse(raw) as Partial<T>;
    return { ...fallback, ...parsed };
  } catch {
    return fallback;
  }
}

/** Parse the JSON settings columns with defaults filled in. */
export function storefrontConfig(storefront: Storefront, storeName = 'Store'): StorefrontConfig {
  return {
    theme: parseJson(storefront.themeJson, defaultTheme(storeName)),
    branding: parseJson(storefront.brandingJson, defaultBranding(storeName)),
    payment: parseJson(storefront.paymentJson, defaultPayment('USD')),
    shipping: parseJson(storefront.shippingJson, defaultShipping()),
    seo: parseJson(storefront.seoJson, defaultSeo(storeName)),
  };
}

export interface UpdateStorefrontInput {
  slug?: string;
  status?: Storefront['status'];
  domain?: string | null;
  domainStatus?: Storefront['domainStatus'];
  theme?: Partial<StorefrontTheme>;
  branding?: Partial<StorefrontBranding>;
  payment?: Partial<StorefrontPayment>;
  shipping?: Partial<StorefrontShipping>;
  seo?: Partial<StorefrontSeo>;
}

export interface CreateStorefrontOrderInput {
  storefrontId: string;
  customerName: string;
  customerEmail: string;
  customerPhone?: string;
  fulfillment: StorefrontOrder['fulfillment'];
  shippingAddress?: string;
  note?: string;
  lines: Array<{ productId: string; variantId?: string | null; qty: number }>;
  couponCode?: string | null;
  idempotencyKey?: string | null;
}

export interface CreateStorefrontOrderResult {
  order: StorefrontOrder;
  items: StorefrontOrderItem[];
}

function orderOutbox(order: StorefrontOrder) {
  return { op: 'upsert' as const, collection: 'StorefrontOrder', docId: order.id, payload: order };
}

function couponOutbox(coupon: StorefrontCoupon) {
  return { op: 'upsert' as const, collection: 'StorefrontCoupon', docId: coupon.id, payload: coupon };
}

function itemsOutbox(items: StorefrontOrderItem[]) {
  return items.map((item) => ({
    op: 'upsert' as const,
    collection: 'StorefrontOrderItem',
    docId: item.id,
    payload: item,
  }));
}

function parseImageList(raw: string): string[] {
  try {
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed)
      ? parsed.filter((value): value is string => typeof value === 'string').slice(0, 6)
      : [];
  } catch {
    return [];
  }
}

function evaluateCouponInTx(
  d: DB,
  storefrontId: string,
  rawCode: string,
  subtotalCents: number,
): { valid: true; coupon: StorefrontCoupon; discountCents: number } | { valid: false; reason: string } {
  const code = rawCode.trim().toUpperCase();
  if (!code) return { valid: false, reason: 'Enter a promo code.' };
  const coupon = d
    .prepare<[string, string], StorefrontCoupon>(
      `SELECT * FROM storefront_coupons
       WHERE storefrontId=? AND code = ? COLLATE NOCASE AND deletedAt IS NULL`,
    )
    .get(storefrontId, code);
  if (!coupon || coupon.active !== 1) {
    return { valid: false, reason: 'Promo code is not valid.' };
  }
  const now = nowISO();
  if (coupon.startsAt && now < coupon.startsAt) {
    return { valid: false, reason: 'This promo code is not active yet.' };
  }
  if (coupon.expiresAt && now > coupon.expiresAt) {
    return { valid: false, reason: 'This promo code has expired.' };
  }
  if (coupon.maxUses !== null && coupon.usedCount >= coupon.maxUses) {
    return { valid: false, reason: 'This promo code has reached its redemption limit.' };
  }
  if (subtotalCents < coupon.minOrderCents) {
    return { valid: false, reason: 'Order subtotal does not meet the minimum for this promo code.' };
  }
  const discountCents =
    coupon.discountType === 'percent'
      ? Math.min(subtotalCents, Math.round((subtotalCents * Math.min(100, Math.max(0, coupon.discountValue))) / 100))
      : Math.min(subtotalCents, Math.max(0, coupon.discountValue));
  if (discountCents <= 0) {
    return { valid: false, reason: 'Promo code does not apply to this cart.' };
  }
  return { valid: true, coupon, discountCents };
}

/** Release holds whose deadline passed. Operational state — not synced. */
function expireReservationsInTx(d: DB, storeId?: string): number {
  const now = nowISO();
  const info = storeId
    ? d
        .prepare(
          `UPDATE storefront_stock_reservations SET status='expired', releasedAt=?
           WHERE storeId=? AND status='active' AND expiresAt <= ?`,
        )
        .run(now, storeId, now)
    : d
        .prepare(
          `UPDATE storefront_stock_reservations SET status='expired', releasedAt=?
           WHERE status='active' AND expiresAt <= ?`,
        )
        .run(now, now);
  return info.changes;
}

function reservedQuantitiesInTx(d: DB, storeId: string): Map<string, number> {
  const now = nowISO();
  const rows = d
    .prepare<[string, string], { productId: string; qty: number }>(
      `SELECT productId, SUM(qty) AS qty FROM storefront_stock_reservations
       WHERE storeId=? AND status='active' AND expiresAt > ?
       GROUP BY productId`,
    )
    .all(storeId, now);
  return new Map(rows.map((row) => [row.productId, Number(row.qty)]));
}

function consumeReservationsInTx(d: DB, orderId: string): void {
  d.prepare(
    `UPDATE storefront_stock_reservations SET status='consumed', releasedAt=?
     WHERE orderId=? AND status='active'`,
  ).run(nowISO(), orderId);
}

function releaseReservationsInTx(d: DB, orderId: string, status: 'released' | 'expired'): void {
  d.prepare(
    `UPDATE storefront_stock_reservations SET status=?, releasedAt=?
     WHERE orderId=? AND status='active'`,
  ).run(status, nowISO(), orderId);
}

function orderItemsInTx(d: DB, orderId: string): StorefrontOrderItem[] {
  return d
    .prepare<[string], StorefrontOrderItem>(
      'SELECT * FROM storefront_order_items WHERE orderId=? ORDER BY rowid ASC',
    )
    .all(orderId);
}

/** Generate a customer-facing order number that is unique per storefront. */
function orderNumber(now: string, id: string): string {
  return `SO-${now.replace(/\D/g, '').slice(0, 12)}-${id.slice(-4).toUpperCase()}`;
}

export const storefrontRepo = {
  ensureForStore(storeId: string, actorId: string): Storefront {
    return writeTx((d) => {
      const existing = d
        .prepare<[string], Storefront>('SELECT * FROM storefronts WHERE storeId=?')
        .get(storeId);
      if (existing) {
        if (existing.domain && !existing.domainVerificationToken) {
          const next: Storefront = {
            ...existing,
            domainVerificationToken: newDomainVerificationToken(),
            updatedAt: nowISO(),
          };
          d.prepare('UPDATE storefronts SET domainVerificationToken=?, updatedAt=? WHERE id=?').run(
            next.domainVerificationToken,
            next.updatedAt,
            next.id,
          );
          return {
            result: next,
            outbox: [{ op: 'upsert', collection: 'Storefront', docId: next.id, payload: next }],
          };
        }
        return { result: existing, outbox: [] };
      }

      const store = d
        .prepare<[string], { name: string; slug: string; currency: string; brandJson: string }>(
          'SELECT name, slug, currency, brandJson FROM stores WHERE id=? AND deletedAt IS NULL',
        )
        .get(storeId);
      if (!store) throw new Error('Store not found.');

      let brand: { accent?: string; tagline?: string; logoDataUrl?: string } = {};
      try {
        brand = JSON.parse(store.brandJson) as typeof brand;
      } catch {
        brand = {};
      }

      // A store's public slug is derived from its store slug, then made unique
      // across the platform because storefronts are addressed by slug globally.
      const base = slugify(store.slug || store.name) || 'store';
      let slug = base;
      let suffix = 1;
      const taken = d.prepare<[string], { id: string }>(
        'SELECT id FROM storefronts WHERE slug = ? COLLATE NOCASE',
      );
      // `by-domain` is the proxy's internal custom-domain resolver route.
      while (slug === 'by-domain' || taken.get(slug)) {
        suffix += 1;
        slug = `${base}-${suffix}`;
      }

      const now = nowISO();
      const storefront: Storefront = {
        id: newId(),
        storeId,
        slug,
        status: 'draft',
        domain: null,
        domainStatus: 'unverified',
        domainVerificationToken: '',
        domainVerifiedAt: null,
        domainLastCheckedAt: null,
        themeJson: JSON.stringify(defaultTheme(store.name, brand.accent ?? '#0ea5e9')),
        brandingJson: JSON.stringify(
          defaultBranding(store.name, brand.tagline ?? '', brand.logoDataUrl ?? ''),
        ),
        paymentJson: JSON.stringify(defaultPayment(store.currency)),
        shippingJson: JSON.stringify(defaultShipping()),
        seoJson: JSON.stringify(defaultSeo(store.name)),
        createdBy: actorId,
        createdAt: now,
        updatedAt: now,
      };
      d.prepare(
        `INSERT INTO storefronts(id,storeId,slug,status,domain,domainStatus,domainVerificationToken,domainVerifiedAt,domainLastCheckedAt,themeJson,brandingJson,paymentJson,shippingJson,seoJson,createdBy,createdAt,updatedAt)
         VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      ).run(
        storefront.id,
        storefront.storeId,
        storefront.slug,
        storefront.status,
        storefront.domain,
        storefront.domainStatus,
        storefront.domainVerificationToken,
        storefront.domainVerifiedAt,
        storefront.domainLastCheckedAt,
        storefront.themeJson,
        storefront.brandingJson,
        storefront.paymentJson,
        storefront.shippingJson,
        storefront.seoJson,
        storefront.createdBy,
        storefront.createdAt,
        storefront.updatedAt,
      );
      return {
        result: storefront,
        outbox: [
          { op: 'upsert', collection: 'Storefront', docId: storefront.id, payload: storefront },
        ],
      };
    });
  },

  byStoreId(storeId: string): Storefront | undefined {
    return getDB()
      .prepare<[string], Storefront>('SELECT * FROM storefronts WHERE storeId=?')
      .get(storeId);
  },

  bySlug(slug: string): Storefront | undefined {
    return getDB()
      .prepare<[string], Storefront>('SELECT * FROM storefronts WHERE slug = ? COLLATE NOCASE')
      .get(slug.trim());
  },

  /** Only a live storefront is publicly addressable by slug. */
  publicBySlug(slug: string): Storefront | undefined {
    return getDB()
      .prepare<[string], Storefront>(
        "SELECT * FROM storefronts WHERE slug = ? COLLATE NOCASE AND status='live'",
      )
      .get(slug.trim());
  },

  /**
   * Resolve a custom domain. Serving requires both a live storefront and a
   * verified domain so an unverified hostname can never impersonate a store.
   */
  publicByDomain(domain: string): Storefront | undefined {
    const host = normalizeDomain(domain);
    if (!host) return undefined;
    return getDB()
      .prepare<[string], Storefront>(
        `SELECT * FROM storefronts
         WHERE domain = ? COLLATE NOCASE AND domainStatus='verified' AND status='live'`,
      )
      .get(host);
  },

  update(storeId: string, input: UpdateStorefrontInput): Storefront {
    return writeTx((d) => {
      const cur = d
        .prepare<[string], Storefront>('SELECT * FROM storefronts WHERE storeId=?')
        .get(storeId);
      if (!cur) throw new Error('Storefront not found.');
      const now = nowISO();

      let slug = cur.slug;
      if (input.slug !== undefined) {
        slug = slugify(input.slug);
        if (slug.length < 2) throw new Error('Storefront address must be at least 2 characters.');
        if (slug === 'by-domain') throw new Error('That storefront address is reserved.');
        const conflict = d
          .prepare<[string, string], { id: string }>(
            'SELECT id FROM storefronts WHERE slug = ? COLLATE NOCASE AND id != ?',
          )
          .get(slug, cur.id);
        if (conflict) throw new Error('That storefront address is already taken.');
      }

      let domain = cur.domain;
      let domainStatus = input.domainStatus ?? cur.domainStatus;
      let domainVerificationToken = cur.domainVerificationToken || '';
      let domainVerifiedAt = cur.domainVerifiedAt;
      let domainLastCheckedAt = cur.domainLastCheckedAt;
      if (input.domain !== undefined) {
        domain = normalizeDomain(input.domain);
        if (input.domain && !domain) {
          throw new Error('Enter a valid domain like shop.example.com.');
        }
        // A changed hostname must be re-verified before it can serve traffic,
        // and gets a brand-new token the old zone cannot satisfy.
        if (domain !== cur.domain) {
          domainStatus = 'unverified';
          domainVerifiedAt = null;
          domainLastCheckedAt = null;
          domainVerificationToken = domain ? newDomainVerificationToken() : '';
        }
      }
      if (!domain) {
        domainStatus = 'unverified';
        domainVerifiedAt = null;
        domainLastCheckedAt = null;
        domainVerificationToken = '';
      } else if (!domainVerificationToken) {
        domainVerificationToken = newDomainVerificationToken();
      }
      if (domain && input.domain === undefined && input.domainStatus === undefined) {
        domainStatus = cur.domainStatus;
      }

      const config = storefrontConfig(cur);
      const theme = { ...config.theme, ...(input.theme ?? {}) };
      const branding = { ...config.branding, ...(input.branding ?? {}) };
      const payment = { ...config.payment, ...(input.payment ?? {}) };
      const shipping = { ...config.shipping, ...(input.shipping ?? {}) };
      const seo = { ...config.seo, ...(input.seo ?? {}) };
      if (input.theme?.accent !== undefined) theme.accent = input.theme.accent;
      if (input.branding?.whiteLabel !== undefined) {
        branding.whiteLabel = input.branding.whiteLabel === 1 ? 1 : 0;
      }
      if (input.shipping?.deliveryEnabled !== undefined) {
        shipping.deliveryEnabled = input.shipping.deliveryEnabled === 1 ? 1 : 0;
      }
      if (input.shipping?.pickupEnabled !== undefined) {
        shipping.pickupEnabled = input.shipping.pickupEnabled === 1 ? 1 : 0;
      }

      const next: Storefront = {
        ...cur,
        slug,
        status: input.status ?? cur.status,
        domain,
        domainStatus,
        domainVerificationToken,
        domainVerifiedAt,
        domainLastCheckedAt,
        themeJson: JSON.stringify(theme),
        brandingJson: JSON.stringify(branding),
        paymentJson: JSON.stringify(payment),
        shippingJson: JSON.stringify(shipping),
        seoJson: JSON.stringify(seo),
        updatedAt: now,
      };
      d.prepare(
        `UPDATE storefronts SET slug=?, status=?, domain=?, domainStatus=?,
           domainVerificationToken=?, domainVerifiedAt=?, domainLastCheckedAt=?,
           themeJson=?, brandingJson=?, paymentJson=?, shippingJson=?, seoJson=?, updatedAt=?
         WHERE id=?`,
      ).run(
        next.slug,
        next.status,
        next.domain,
        next.domainStatus,
        next.domainVerificationToken,
        next.domainVerifiedAt,
        next.domainLastCheckedAt,
        next.themeJson,
        next.brandingJson,
        next.paymentJson,
        next.shippingJson,
        next.seoJson,
        next.updatedAt,
        next.id,
      );
      return {
        result: next,
        outbox: [{ op: 'upsert', collection: 'Storefront', docId: next.id, payload: next }],
      };
    });
  },

  /**
   * Products listed publicly: active, published, and never cost fields.
   * `availableQty` excludes active checkout holds, while `stockQty` stays the
   * physical on-hand count.
   */
  publicProducts(storeId: string): PublicStorefrontProduct[] {
    const d = getDB();
    expireReservationsInTx(d, storeId);
    const rows = d
      .prepare<[string, string], {
        id: string;
        sku: string;
        name: string;
        description: string;
        categoryId: string | null;
        categoryName: string | null;
        categoryParentId: string | null;
        categoryParentName: string | null;
        priceCents: number;
        onlineCompareAtCents: number | null;
        stockQty: number;
        trackStock: 0 | 1;
        onlineFeatured: 0 | 1;
        reservedQty: number;
        onlineImagesJson: string;
      }>(
        `SELECT p.id, p.sku, p.name, p.description,
                p.categoryId, c.name AS categoryName,
                c.parentId AS categoryParentId,
                parent.name AS categoryParentName,
                COALESCE(p.onlinePriceCents, p.sellCents) AS priceCents,
                p.onlineCompareAtCents,
                p.stockQty, p.trackStock, p.onlineFeatured, p.onlineImagesJson,
                COALESCE((
                  SELECT SUM(r.qty) FROM storefront_stock_reservations r
                  WHERE r.storeId = p.storeId AND r.productId = p.id
                    AND r.status = 'active' AND r.expiresAt > ?
                ), 0) AS reservedQty
         FROM products p
         LEFT JOIN product_categories c
           ON c.id = p.categoryId AND c.storeId = p.storeId AND c.deletedAt IS NULL
         LEFT JOIN product_categories parent
           ON parent.id = c.parentId AND parent.storeId = p.storeId AND parent.deletedAt IS NULL
         WHERE p.storeId=? AND p.deletedAt IS NULL AND p.active=1 AND p.onlinePublished=1
         ORDER BY p.onlineFeatured DESC, p.name COLLATE NOCASE ASC`,
      )
      .all(nowISO(), storeId);
    const variantRows = d
      .prepare<[string], ProductVariant>(
        `SELECT * FROM product_variants
         WHERE storeId = ? AND deletedAt IS NULL AND active = 1
         ORDER BY createdAt ASC`,
      )
      .all(storeId);
    const variantsByProduct = new Map<string, ProductVariant[]>();
    for (const v of variantRows) {
      const list = variantsByProduct.get(v.productId) ?? [];
      list.push(v);
      variantsByProduct.set(v.productId, list);
    }

    return rows.map((row) => {
      const priceCents = Number(row.priceCents);
      const rawCompare =
        row.onlineCompareAtCents === null || row.onlineCompareAtCents === undefined
          ? null
          : Number(row.onlineCompareAtCents);
      const rawVariants = variantsByProduct.get(row.id) ?? [];
      const productAvailable =
        row.trackStock === 1
          ? Math.max(0, Number(row.stockQty) - Number(row.reservedQty))
          : Number(row.stockQty);
      const variants: PublicProductVariant[] = rawVariants.map((v) => ({
        id: v.id,
        sku: v.sku,
        name: v.name,
        priceDeltaCents: v.priceDeltaCents,
        priceCents: Math.max(0, priceCents + v.priceDeltaCents),
        stockQty: row.trackStock === 1 ? Math.min(v.stockQty, productAvailable) : v.stockQty,
      }));
      return {
        id: row.id,
        sku: row.sku,
        name: row.name,
        description: row.description,
        categoryId: row.categoryId,
        categoryName: row.categoryName ?? '',
        categoryParentId: row.categoryParentId ?? null,
        categoryParentName: row.categoryParentName ?? null,
        priceCents,
        compareAtPriceCents: rawCompare !== null && rawCompare > priceCents ? rawCompare : null,
        stockQty: Number(row.stockQty),
        availableQty: productAvailable,
        trackStock: row.trackStock,
        featured: row.onlineFeatured === 1 ? 1 : 0,
        images: parseImageList(row.onlineImagesJson),
        variants: variants.length > 0 ? variants : undefined,
      };
    });
  },

  /** Release expired holds (called lazily and by maintenance scripts). */
  sweepReservations(storeId?: string): number {
    return expireReservationsInTx(getDB(), storeId);
  },

  /** Replace the storefront-only price override, compare-at price, and image gallery. */
  updateStorefrontProduct(
    storeId: string,
    productId: string,
    input: { onlinePriceCents: number | null; onlineCompareAtCents?: number | null; images: string[] },
  ): Product | undefined {
    return writeTx((d) => {
      const cur = d
        .prepare<[string, string], Product>(
          'SELECT * FROM products WHERE storeId=? AND id=? AND deletedAt IS NULL',
        )
        .get(storeId, productId);
      if (!cur) return { result: undefined, outbox: [] };
      const next: Product = {
        ...cur,
        onlinePriceCents: input.onlinePriceCents,
        onlineCompareAtCents:
          input.onlineCompareAtCents === undefined
            ? (cur.onlineCompareAtCents ?? null)
            : input.onlineCompareAtCents,
        onlineImagesJson: JSON.stringify(input.images.slice(0, 6)),
        updatedAt: nowISO(),
      };
      d.prepare(
        'UPDATE products SET onlinePriceCents=?, onlineCompareAtCents=?, onlineImagesJson=?, updatedAt=? WHERE storeId=? AND id=?',
      ).run(
        next.onlinePriceCents,
        next.onlineCompareAtCents ?? null,
        next.onlineImagesJson,
        next.updatedAt,
        storeId,
        productId,
      );
      return {
        result: next,
        outbox: [{ op: 'upsert', collection: 'Product', docId: productId, payload: next }],
      };
    });
  },

  setProductPublished(storeId: string, productId: string, published: boolean): Product | undefined {
    return productsRepo.setOnlinePublished(storeId, productId, published);
  },

  setProductFeatured(storeId: string, productId: string, featured: boolean): Product | undefined {
    return productsRepo.setOnlineFeatured(storeId, productId, featured);
  },

  /**
   * Create a pending customer order. Prices, shipping, and stock are computed
   * server-side from the published catalog — the request only supplies
   * product ids and quantities.
   */
  createOrder(input: CreateStorefrontOrderInput): CreateStorefrontOrderResult {
    if (input.lines.length === 0) throw new Error('Your cart is empty.');
    if (input.lines.length > 50) throw new Error('Too many different products in one order.');

    if (input.idempotencyKey) {
      const existing = getDB()
        .prepare<[string, string], StorefrontOrder>(
          'SELECT * FROM storefront_orders WHERE storefrontId=? AND idempotencyKey=?',
        )
        .get(input.storefrontId, input.idempotencyKey);
      if (existing) {
        return { order: existing, items: orderItemsInTx(getDB(), existing.id) };
      }
    }

    const orderId = newId();
    const now = nowISO();

    return writeTx((d) => {
      const storefront = d
        .prepare<[string], Storefront>(
          "SELECT * FROM storefronts WHERE id=? AND status='live'",
        )
        .get(input.storefrontId);
      if (!storefront) throw new Error('This storefront is not open right now.');      const store = d
        .prepare<[string], { id: string; currency: string; name: string }>(
          'SELECT id, currency, name FROM stores WHERE id=? AND deletedAt IS NULL',
        )
        .get(storefront.storeId);
      if (!store) throw new Error('Store not found.');

      const config = storefrontConfig(storefront, store.name);
      expireReservationsInTx(d, storefront.storeId);
      const reserved = reservedQuantitiesInTx(d, storefront.storeId);
      let subtotalCents = 0;
      const items: StorefrontOrderItem[] = [];
      const reservable: Array<{ productId: string; qty: number }> = [];

      const claimedByProduct = new Map<string, number>();
      const claimedByVariant = new Map<string, number>();

      for (const line of input.lines) {
        if (!Number.isInteger(line.qty) || line.qty <= 0) {
          throw new Error('Quantities must be whole numbers greater than zero.');
        }
        if (line.qty > 25) throw new Error('Maximum quantity per product is 25.');
        const product = d
          .prepare<[string, string], Product>(
            `SELECT * FROM products
             WHERE storeId=? AND id=? AND deletedAt IS NULL AND active=1 AND onlinePublished=1`,
          )
          .get(storefront.storeId, line.productId);
        if (!product) throw new Error('One of the products is no longer available.');

        let variant: ProductVariant | undefined;
        if (line.variantId) {
          variant = d
            .prepare<[string, string, string], ProductVariant>(
              `SELECT * FROM product_variants
               WHERE id=? AND storeId=? AND productId=? AND deletedAt IS NULL AND active=1`,
            )
            .get(line.variantId, storefront.storeId, product.id);
          if (!variant) {
            throw new Error(`The selected option for ${product.name} is no longer available.`);
          }
        }

        const alreadyClaimedProd = claimedByProduct.get(product.id) ?? 0;
        const available = product.stockQty - (reserved.get(product.id) ?? 0) - alreadyClaimedProd;
        if (product.trackStock === 1 && available < line.qty) {
          throw new Error(`Only ${Math.max(0, available)} of ${product.name} left in stock.`);
        }
        if (variant && product.trackStock === 1) {
          const alreadyClaimedVar = claimedByVariant.get(variant.id) ?? 0;
          const varAvail = variant.stockQty - alreadyClaimedVar;
          if (varAvail < line.qty) {
            throw new Error(
              `Only ${Math.max(0, varAvail)} of ${product.name} (${variant.name}) left in stock.`,
            );
          }
          claimedByVariant.set(variant.id, alreadyClaimedVar + line.qty);
        }
        claimedByProduct.set(product.id, alreadyClaimedProd + line.qty);

        const basePrice = product.onlinePriceCents ?? product.sellCents;
        const unitPriceCents = Math.max(0, basePrice + (variant?.priceDeltaCents ?? 0));
        const lineTotal = unitPriceCents * line.qty;
        subtotalCents += lineTotal;
        if (product.trackStock === 1) reservable.push({ productId: product.id, qty: line.qty });
        items.push({
          id: newId(),
          storeId: storefront.storeId,
          orderId,
          productId: product.id,
          variantId: variant?.id ?? null,
          variantLabel: variant?.name ?? null,
          productName: product.name,
          productSku: variant?.sku || product.sku,
          qty: line.qty,
          unitPriceCents,
          lineTotalCents: lineTotal,
        });
      }

      if (input.fulfillment === 'delivery' && config.shipping.deliveryEnabled !== 1) {
        throw new Error('This store does not offer delivery.');
      }
      if (input.fulfillment === 'pickup' && config.shipping.pickupEnabled !== 1) {
        throw new Error('This store does not offer pickup.');
      }
      if (input.fulfillment === 'delivery' && (input.shippingAddress ?? '').trim().length < 6) {
        throw new Error('Add a delivery address.');
      }

      let discountCents = 0;
      let couponId: string | null = null;
      let couponCode = '';
      let updatedCoupon: StorefrontCoupon | null = null;
      if (input.couponCode && input.couponCode.trim()) {
        const check = evaluateCouponInTx(d, storefront.id, input.couponCode, subtotalCents);
        if (!check.valid) throw new Error(check.reason);
        discountCents = check.discountCents;
        couponId = check.coupon.id;
        couponCode = check.coupon.code;
        updatedCoupon = {
          ...check.coupon,
          usedCount: check.coupon.usedCount + 1,
          updatedAt: now,
        };
        d.prepare('UPDATE storefront_coupons SET usedCount=?, updatedAt=? WHERE id=?').run(
          updatedCoupon.usedCount,
          updatedCoupon.updatedAt,
          updatedCoupon.id,
        );
      }

      let shippingCents = 0;
      if (input.fulfillment === 'delivery') {
        const freeOver = config.shipping.freeDeliveryOverCents;
        const qualifiesFree = freeOver > 0 && subtotalCents >= freeOver;
        shippingCents = qualifiesFree ? 0 : Math.max(0, config.shipping.flatRateCents);
      }
      const total = Math.max(0, subtotalCents - discountCents) + shippingCents;
      if (total <= 0) throw new Error('Order total must be greater than zero.');

      const order: StorefrontOrder = {
        id: orderId,
        storeId: storefront.storeId,
        storefrontId: storefront.id,
        number: orderNumber(now, orderId),
        customerName: input.customerName.trim(),
        customerEmail: input.customerEmail.trim().toLowerCase(),
        customerPhone: (input.customerPhone ?? '').trim(),
        fulfillment: input.fulfillment,
        shippingAddress: input.fulfillment === 'delivery' ? (input.shippingAddress ?? '').trim() : '',
        note: (input.note ?? '').trim(),
        subtotalCents,
        discountCents,
        couponId,
        couponCode,
        shippingCents,
        totalCents: total,
        currency: store.currency,
        paymentMode: config.payment.mode,
        paymentStatus: 'pending',
        paymentProvider: '',
        paymentReference: '',
        paymentUrl: '',
        saleId: null,
        status: 'pending',
        idempotencyKey: input.idempotencyKey ?? null,
        createdAt: now,
        updatedAt: now,
        paidAt: null,
        cancelledAt: null,
        fulfilledAt: null,
        trackingNumber: '',
        trackingUrl: '',
      };

      d.prepare(
        `INSERT INTO storefront_orders(id,storeId,storefrontId,number,customerName,customerEmail,
           customerPhone,fulfillment,shippingAddress,note,subtotalCents,discountCents,couponId,couponCode,
           shippingCents,totalCents,currency,paymentMode,paymentStatus,paymentProvider,paymentReference,paymentUrl,saleId,
           status,idempotencyKey,createdAt,updatedAt,paidAt,cancelledAt,
           fulfilledAt,trackingNumber,trackingUrl)
         VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      ).run(
        order.id,
        order.storeId,
        order.storefrontId,
        order.number,
        order.customerName,
        order.customerEmail,
        order.customerPhone,
        order.fulfillment,
        order.shippingAddress,
        order.note,
        order.subtotalCents,
        order.discountCents ?? 0,
        order.couponId ?? null,
        order.couponCode ?? '',
        order.shippingCents,
        order.totalCents,
        order.currency,
        order.paymentMode,
        order.paymentStatus,
        order.paymentProvider,
        order.paymentReference,
        order.paymentUrl,
        order.saleId,
        order.status,
        order.idempotencyKey,
        order.createdAt,
        order.updatedAt,
        order.paidAt,
        order.cancelledAt,
        order.fulfilledAt,
        order.trackingNumber,
        order.trackingUrl,
      );

      const itemStmt = d.prepare(
        `INSERT INTO storefront_order_items(id,storeId,orderId,productId,variantId,variantLabel,productName,productSku,
           qty,unitPriceCents,lineTotalCents)
         VALUES(?,?,?,?,?,?,?,?,?,?,?)`,
      );
      for (const item of items) {
        itemStmt.run(
          item.id,
          item.storeId,
          item.orderId,
          item.productId,
          item.variantId ?? null,
          item.variantLabel ?? null,
          item.productName,
          item.productSku,
          item.qty,
          item.unitPriceCents,
          item.lineTotalCents,
        );
      }

      // Reserve the tracked lines until payment (or expiry), so a second
      // shopper cannot buy stock that is already in someone's checkout.
      if (reservable.length > 0) {
        const holdMinutes = Math.min(240, Math.max(1, Number(config.payment.inventoryHoldMinutes) || 30));
        const expiresAt = new Date(Date.now() + holdMinutes * 60_000).toISOString();
        const reserveStmt = d.prepare(
          `INSERT INTO storefront_stock_reservations(id,storeId,storefrontId,orderId,productId,qty,status,expiresAt,createdAt)
           VALUES(?,?,?,?,?,?,'active',?,?)`,
        );
        for (const line of reservable) {
          reserveStmt.run(
            newId(),
            storefront.storeId,
            storefront.id,
            order.id,
            line.productId,
            line.qty,
            expiresAt,
            now,
          );
        }
      }

      return {
        result: { order, items },
        outbox: [
          orderOutbox(order),
          ...itemsOutbox(items),
          ...(updatedCoupon ? [couponOutbox(updatedCoupon)] : []),
        ],
      };
    });
  },

  /** Attach the OpenPay charge reference / redirect URL to a pending order. */
  setPaymentIntent(
    orderId: string,
    input: { reference: string; url: string; provider: string },
  ): StorefrontOrder {
    return writeTx((d) => {
      const order = d
        .prepare<[string], StorefrontOrder>('SELECT * FROM storefront_orders WHERE id=?')
        .get(orderId);
      if (!order) throw new Error('Order not found.');
      if (order.status !== 'pending') return { result: order, outbox: [] };
      const next: StorefrontOrder = {
        ...order,
        paymentReference: input.reference,
        paymentUrl: input.url,
        paymentProvider: input.provider,
        updatedAt: nowISO(),
      };
      d.prepare(
        'UPDATE storefront_orders SET paymentReference=?, paymentUrl=?, paymentProvider=?, updatedAt=? WHERE id=?',
      ).run(next.paymentReference, next.paymentUrl, next.paymentProvider, next.updatedAt, next.id);
      return { result: next, outbox: [orderOutbox(next)] };
    });
  },

  /**
   * Confirm payment and turn the order into a real sale.
   *
   * The sale is created in a nested transaction inside this write, so the order
   * status, stock decrement, sale record, and finance posting either all commit
   * or all roll back. Confirmation is idempotent per order.
   */
  markPaid(input: {
    orderId: string;
    actorId?: string | null;
    paymentReference?: string;
    paymentProvider?: string;
  }): StorefrontOrder {
    return writeTx((d) => {
      const order = d
        .prepare<[string], StorefrontOrder>('SELECT * FROM storefront_orders WHERE id=?')
        .get(input.orderId);
      if (!order) throw new Error('Order not found.');
      if (order.status === 'paid') return { result: order, outbox: [] };
      if (order.status === 'cancelled') {
        throw new Error('This order was cancelled and can no longer be paid.');
      }

      const items = orderItemsInTx(d, order.id);
      if (items.length === 0) throw new Error('This order has no items.');

      // Payment can arrive after the checkout hold expired. Re-check
      // availability and re-establish the hold atomically instead of taking
      // stock that another active checkout is holding.
      const staleHolds = d
        .prepare<[string], { productId: string; qty: number; status: string }>(
          'SELECT productId, qty, status FROM storefront_stock_reservations WHERE orderId=?',
        )
        .all(order.id)
        .filter((hold) => hold.status !== 'active');
      if (staleHolds.length > 0) {
        const reservedElsewhere = reservedQuantitiesInTx(d, order.storeId);
        for (const hold of staleHolds) {
          const product = d
            .prepare<[string, string], { name: string; stockQty: number; trackStock: 0 | 1 }>(
              'SELECT name, stockQty, trackStock FROM products WHERE storeId=? AND id=?',
            )
            .get(order.storeId, hold.productId);
          if (!product || product.trackStock !== 1) continue;
          const available = product.stockQty - (reservedElsewhere.get(hold.productId) ?? 0);
          if (available < hold.qty) {
            throw new Error(`Insufficient stock for ${product.name} after the checkout hold expired.`);
          }
        }
        d.prepare(
          `UPDATE storefront_stock_reservations
           SET status='active', expiresAt=?, releasedAt=NULL
           WHERE orderId=? AND status='expired'`,
        ).run(new Date(Date.now() + 10 * 60_000).toISOString(), order.id);
      }

      const storefront = d
        .prepare<[string], Storefront>('SELECT * FROM storefronts WHERE id=?')
        .get(order.storefrontId);
      if (!storefront) throw new Error('Storefront not found.');

      // Convert the checkout hold into a committed sale. If the checkout fails,
      // the outer transaction rolls back and the hold stays active until expiry.
      consumeReservationsInTx(d, order.id);

      const now = nowISO();
      const extraOutbox: import('./_tx').OutboxEntry[] = [];
      let customerId: string | null = null;
      const emailKey = order.customerEmail.trim().toLowerCase();
      if (emailKey) {
        const existingCustomer = d
          .prepare<[string, string], Customer>(
            `SELECT * FROM customers
             WHERE storeId=? AND LOWER(email)=? AND deletedAt IS NULL
             ORDER BY createdAt ASC LIMIT 1`,
          )
          .get(order.storeId, emailKey);
        if (existingCustomer) {
          customerId = existingCustomer.id;
          const nextPhone = existingCustomer.phone || order.customerPhone.trim();
          const nextName = existingCustomer.name || order.customerName.trim();
          if (nextPhone !== existingCustomer.phone || nextName !== existingCustomer.name) {
            const updatedCustomer: Customer = {
              ...existingCustomer,
              name: nextName,
              phone: nextPhone,
              updatedAt: now,
            };
            d.prepare('UPDATE customers SET name=?, phone=?, updatedAt=? WHERE id=?').run(
              updatedCustomer.name,
              updatedCustomer.phone,
              updatedCustomer.updatedAt,
              updatedCustomer.id,
            );
            extraOutbox.push({
              op: 'upsert',
              collection: 'Customer',
              docId: updatedCustomer.id,
              payload: updatedCustomer,
            });
          }
        } else if (order.customerName.trim()) {
          const createdCustomer: Customer = {
            id: newId(),
            storeId: order.storeId,
            name: order.customerName.trim(),
            phone: order.customerPhone.trim(),
            email: emailKey,
            notes: 'Online storefront customer',
            createdAt: now,
            updatedAt: now,
            deletedAt: null,
          };
          d.prepare(
            `INSERT INTO customers(id,storeId,name,phone,email,notes,createdAt,updatedAt)
             VALUES(?,?,?,?,?,?,?,?)`,
          ).run(
            createdCustomer.id,
            createdCustomer.storeId,
            createdCustomer.name,
            createdCustomer.phone,
            createdCustomer.email,
            createdCustomer.notes,
            createdCustomer.createdAt,
            createdCustomer.updatedAt,
          );
          customerId = createdCustomer.id;
          extraOutbox.push({
            op: 'upsert',
            collection: 'Customer',
            docId: createdCustomer.id,
            payload: createdCustomer,
          });
        }
      }

      const method: PaymentMethod = order.paymentMode === 'online' ? 'mobile' : 'cash';
      // salesRepo.checkout re-validates stock, decrements inventory, writes the
      // sale + items, and posts the finance credit in one atomic nested write.
      const checkout = salesRepo.checkout({
        storeId: order.storeId,
        cashierId: input.actorId ?? storefront.createdBy,
        customerId,
        // Carry the channel price into the sale so order totals, stock, and the
        // finance ledger agree even when the storefront price differs.
        lines: items.map((item) => ({
          productId: item.productId,
          variantId: item.variantId ?? null,
          qty: item.qty,
          unitPriceCents: item.unitPriceCents,
        })),
        paymentMethod: method,
        discountCents: Math.min(order.discountCents ?? 0, order.subtotalCents),
        note: order.couponCode
          ? `Storefront order ${order.number} (Promo ${order.couponCode})`
          : `Storefront order ${order.number}`,
        idempotencyKey: `storefront:${order.id}`,
      });

      const next: StorefrontOrder = {
        ...order,
        status: 'paid',
        paymentStatus: 'paid',
        paymentReference: input.paymentReference || order.paymentReference,
        paymentProvider: input.paymentProvider || order.paymentProvider,
        saleId: checkout.sale.id,
        paidAt: now,
        updatedAt: now,
      };
      d.prepare(
        `UPDATE storefront_orders SET status=?, paymentStatus=?, paymentReference=?,
           paymentProvider=?, saleId=?, paidAt=?, updatedAt=? WHERE id=?`,
      ).run(
        next.status,
        next.paymentStatus,
        next.paymentReference,
        next.paymentProvider,
        next.saleId,
        next.paidAt,
        next.updatedAt,
        next.id,
      );
      return { result: next, outbox: [orderOutbox(next), ...extraOutbox] };
    });
  },

  /** A rejected/expired payment fails the order without touching stock. */
  markPaymentFailed(orderId: string, reason = ''): StorefrontOrder {
    return writeTx((d) => {
      const order = d
        .prepare<[string], StorefrontOrder>('SELECT * FROM storefront_orders WHERE id=?')
        .get(orderId);
      if (!order) throw new Error('Order not found.');
      if (order.status !== 'pending') return { result: order, outbox: [] };
      releaseReservationsInTx(d, order.id, 'released');
      const now = nowISO();
      let releasedCoupon: StorefrontCoupon | undefined;
      if (order.couponId) {
        const coupon = d
          .prepare<[string], StorefrontCoupon>('SELECT * FROM storefront_coupons WHERE id=?')
          .get(order.couponId);
        if (coupon && coupon.usedCount > 0) {
          releasedCoupon = { ...coupon, usedCount: Math.max(0, coupon.usedCount - 1), updatedAt: now };
          d.prepare('UPDATE storefront_coupons SET usedCount=?, updatedAt=? WHERE id=?').run(
            releasedCoupon.usedCount,
            releasedCoupon.updatedAt,
            releasedCoupon.id,
          );
        }
      }
      const next: StorefrontOrder = {
        ...order,
        status: 'cancelled',
        paymentStatus: 'failed',
        cancelledAt: now,
        updatedAt: now,
        note: reason ? `${order.note}${order.note ? ' · ' : ''}${reason}`.slice(0, 500) : order.note,
      };
      d.prepare(
        'UPDATE storefront_orders SET status=?, paymentStatus=?, cancelledAt=?, updatedAt=?, note=? WHERE id=?',
      ).run(next.status, next.paymentStatus, next.cancelledAt, next.updatedAt, next.note, next.id);
      return {
        result: next,
        outbox: [orderOutbox(next), ...(releasedCoupon ? [couponOutbox(releasedCoupon)] : [])],
      };
    });
  },

  cancelOrder(storeId: string, orderId: string): StorefrontOrder {
    return writeTx((d) => {
      const order = d
        .prepare<[string, string], StorefrontOrder>(
          'SELECT * FROM storefront_orders WHERE storeId=? AND id=?',
        )
        .get(storeId, orderId);
      if (!order) throw new Error('Order not found.');
      if (order.status !== 'pending') throw new Error('Only unpaid orders can be cancelled.');
      releaseReservationsInTx(d, order.id, 'released');
      const now = nowISO();
      let releasedCoupon: StorefrontCoupon | undefined;
      if (order.couponId) {
        const coupon = d
          .prepare<[string], StorefrontCoupon>('SELECT * FROM storefront_coupons WHERE id=?')
          .get(order.couponId);
        if (coupon && coupon.usedCount > 0) {
          releasedCoupon = { ...coupon, usedCount: Math.max(0, coupon.usedCount - 1), updatedAt: now };
          d.prepare('UPDATE storefront_coupons SET usedCount=?, updatedAt=? WHERE id=?').run(
            releasedCoupon.usedCount,
            releasedCoupon.updatedAt,
            releasedCoupon.id,
          );
        }
      }
      const next: StorefrontOrder = {
        ...order,
        status: 'cancelled',
        paymentStatus: 'cancelled',
        cancelledAt: now,
        updatedAt: now,
      };
      d.prepare(
        'UPDATE storefront_orders SET status=?, paymentStatus=?, cancelledAt=?, updatedAt=? WHERE id=?',
      ).run(next.status, next.paymentStatus, next.cancelledAt, next.updatedAt, next.id);
      return {
        result: next,
        outbox: [orderOutbox(next), ...(releasedCoupon ? [couponOutbox(releasedCoupon)] : [])],
      };
    });
  },

  /** Record an automated DNS check and update the verification state. */
  recordDomainCheck(storeId: string, verified: boolean): Storefront {
    return writeTx((d) => {
      const cur = d
        .prepare<[string], Storefront>('SELECT * FROM storefronts WHERE storeId=?')
        .get(storeId);
      if (!cur) throw new Error('Storefront not found.');
      const now = nowISO();
      const next: Storefront = {
        ...cur,
        domainVerificationToken: cur.domainVerificationToken || newDomainVerificationToken(),
        domainStatus: verified
          ? 'verified'
          : cur.domainStatus === 'verified'
            ? 'verified'
            : 'pending',
        domainVerifiedAt: verified ? (cur.domainVerifiedAt ?? now) : cur.domainVerifiedAt,
        domainLastCheckedAt: now,
        updatedAt: now,
      };
      d.prepare(
        `UPDATE storefronts SET domainVerificationToken=?, domainStatus=?, domainVerifiedAt=?,
           domainLastCheckedAt=?, updatedAt=? WHERE id=?`,
      ).run(
        next.domainVerificationToken,
        next.domainStatus,
        next.domainVerifiedAt,
        next.domainLastCheckedAt,
        next.updatedAt,
        next.id,
      );
      return {
        result: next,
        outbox: [{ op: 'upsert', collection: 'Storefront', docId: next.id, payload: next }],
      };
    });
  },

  /** Mark a paid order fulfilled and attach manual tracking details. */
  fulfillOrder(
    storeId: string,
    orderId: string,
    input: { trackingNumber?: string; trackingUrl?: string },
  ): StorefrontOrder {
    return writeTx((d) => {
      const order = d
        .prepare<[string, string], StorefrontOrder>(
          'SELECT * FROM storefront_orders WHERE storeId=? AND id=?',
        )
        .get(storeId, orderId);
      if (!order) throw new Error('Order not found.');
      if (order.status !== 'paid') throw new Error('Only paid orders can be fulfilled.');
      const now = nowISO();
      const next: StorefrontOrder = {
        ...order,
        fulfilledAt: order.fulfilledAt ?? now,
        trackingNumber: (input.trackingNumber ?? '').trim() || order.trackingNumber,
        trackingUrl: (input.trackingUrl ?? '').trim() || order.trackingUrl,
        updatedAt: now,
      };
      d.prepare(
        'UPDATE storefront_orders SET fulfilledAt=?, trackingNumber=?, trackingUrl=?, updatedAt=? WHERE id=?',
      ).run(next.fulfilledAt, next.trackingNumber, next.trackingUrl, next.updatedAt, next.id);
      return { result: next, outbox: [orderOutbox(next)] };
    });
  },

  /** Live storefronts, used by the sitemap. */
  listLive(): Storefront[] {
    return getDB()
      .prepare<[], Storefront>("SELECT * FROM storefronts WHERE status='live' ORDER BY createdAt ASC")
      .all();
  },

  /** Active holds for an order (used by operations tooling and tests). */
  activeReservations(orderId: string): Array<{ productId: string; qty: number; expiresAt: string; status: string }> {
    return getDB()
      .prepare<[string], { productId: string; qty: number; expiresAt: string; status: string }>(
        `SELECT productId, qty, expiresAt, status FROM storefront_stock_reservations
         WHERE orderId=? ORDER BY createdAt ASC`,
      )
      .all(orderId);
  },

  listOrders(storeId: string, limit = 50): StorefrontOrder[] {
    const capped = Math.min(Math.max(limit, 1), 200);
    return getDB()
      .prepare<[string, number], StorefrontOrder>(
        'SELECT * FROM storefront_orders WHERE storeId=? ORDER BY createdAt DESC LIMIT ?',
      )
      .all(storeId, capped);
  },

  orderItems(orderId: string): StorefrontOrderItem[] {
    return orderItemsInTx(getDB(), orderId);
  },

  orderById(storeId: string, orderId: string): StorefrontOrder | undefined {
    return getDB()
      .prepare<[string, string], StorefrontOrder>(
        'SELECT * FROM storefront_orders WHERE storeId=? AND id=?',
      )
      .get(storeId, orderId);
  },

  /** Public order lookup, scoped to the storefront it was placed on. */
  orderByNumber(storefrontId: string, number: string): StorefrontOrder | undefined {
    return getDB()
      .prepare<[string, string], StorefrontOrder>(
        'SELECT * FROM storefront_orders WHERE storefrontId=? AND number=?',
      )
      .get(storefrontId, number.trim());
  },

  orderByPaymentReference(storefrontId: string, reference: string): StorefrontOrder | undefined {
    if (!reference) return undefined;
    return getDB()
      .prepare<[string, string], StorefrontOrder>(
        'SELECT * FROM storefront_orders WHERE storefrontId=? AND paymentReference=?',
      )
      .get(storefrontId, reference);
  },

  /** Webhook lookup: an order id is globally unique across storefronts. */
  orderByIdAny(orderId: string): StorefrontOrder | undefined {
    if (!orderId) return undefined;
    return getDB()
      .prepare<[string], StorefrontOrder>('SELECT * FROM storefront_orders WHERE id=?')
      .get(orderId);
  },

  /** Map an OpenPay charge reference to its order across every storefront. */
  orderByAnyPaymentReference(reference: string): StorefrontOrder | undefined {
    if (!reference) return undefined;
    return getDB()
      .prepare<[string], StorefrontOrder>(
        'SELECT * FROM storefront_orders WHERE paymentReference=? ORDER BY createdAt DESC LIMIT 1',
      )
      .get(reference);
  },

  counts(storeId: string): { pending: number; paid: number } {
    const row = getDB()
      .prepare<[string], { pending: number; paid: number }>(
        `SELECT
           COALESCE(SUM(CASE WHEN status='pending' THEN 1 ELSE 0 END), 0) AS pending,
           COALESCE(SUM(CASE WHEN status='paid' THEN 1 ELSE 0 END), 0) AS paid
         FROM storefront_orders WHERE storeId=?`,
      )
      .get(storeId);
    return { pending: Number(row?.pending ?? 0), paid: Number(row?.paid ?? 0) };
  },

  /** Summary metrics for the Storefront Admin Overview tab. */
  analytics(storeId: string): {
    pending: number;
    paid: number;
    fulfilled: number;
    cancelled: number;
    totalRevenueCents: number;
    averageOrderCents: number;
    activeHoldCount: number;
  } {
    const d = getDB();
    expireReservationsInTx(d, storeId);
    const row = d
      .prepare<[string], {
        pending: number;
        paid: number;
        fulfilled: number;
        cancelled: number;
        totalRevenueCents: number;
      }>(
        `SELECT
           COALESCE(SUM(CASE WHEN status='pending' THEN 1 ELSE 0 END), 0) AS pending,
           COALESCE(SUM(CASE WHEN status='paid' THEN 1 ELSE 0 END), 0) AS paid,
           COALESCE(SUM(CASE WHEN status='paid' AND fulfilledAt IS NOT NULL THEN 1 ELSE 0 END), 0) AS fulfilled,
           COALESCE(SUM(CASE WHEN status='cancelled' THEN 1 ELSE 0 END), 0) AS cancelled,
           COALESCE(SUM(CASE WHEN status='paid' THEN totalCents ELSE 0 END), 0) AS totalRevenueCents
         FROM storefront_orders WHERE storeId=?`,
      )
      .get(storeId);
    const holds = d
      .prepare<[string, string], { qty: number }>(
        `SELECT COALESCE(SUM(qty), 0) AS qty FROM storefront_stock_reservations
         WHERE storeId=? AND status='active' AND expiresAt > ?`,
      )
      .get(storeId, nowISO());
    const paid = Number(row?.paid ?? 0);
    const totalRevenueCents = Number(row?.totalRevenueCents ?? 0);
    return {
      pending: Number(row?.pending ?? 0),
      paid,
      fulfilled: Number(row?.fulfilled ?? 0),
      cancelled: Number(row?.cancelled ?? 0),
      totalRevenueCents,
      averageOrderCents: paid > 0 ? Math.round(totalRevenueCents / paid) : 0,
      activeHoldCount: Number(holds?.qty ?? 0),
    };
  },

  /** Authenticated-by-email customer self-service order lookup. */
  lookupCustomerOrder(
    storefrontId: string,
    orderNumber: string,
    email: string,
  ): StorefrontOrder | undefined {
    const num = orderNumber.trim();
    const em = email.trim().toLowerCase();
    if (!num || !em) return undefined;
    return getDB()
      .prepare<[string, string, string], StorefrontOrder>(
        `SELECT * FROM storefront_orders
         WHERE storefrontId=? AND number = ? COLLATE NOCASE AND LOWER(customerEmail) = ?`,
      )
      .get(storefrontId, num, em);
  },

  /* --------------------------- Promo / Coupons --------------------------- */

  listCoupons(storeId: string): StorefrontCoupon[] {
    return getDB()
      .prepare<[string], StorefrontCoupon>(
        `SELECT * FROM storefront_coupons
         WHERE storeId=? AND deletedAt IS NULL
         ORDER BY active DESC, createdAt DESC`,
      )
      .all(storeId);
  },

  createCoupon(
    storeId: string,
    storefrontId: string,
    input: {
      code: string;
      description?: string;
      discountType: CouponDiscountType;
      discountValue: number;
      minOrderCents?: number;
      maxUses?: number | null;
      startsAt?: string | null;
      expiresAt?: string | null;
    },
  ): StorefrontCoupon {
    const code = input.code.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
    if (code.length < 2 || code.length > 32) {
      throw new Error('Promo code must be 2–32 letters, numbers, dashes, or underscores.');
    }
    if (input.discountType === 'percent' && (input.discountValue < 1 || input.discountValue > 95)) {
      throw new Error('Percentage discount must be between 1% and 95%.');
    }
    if (input.discountType === 'fixed' && input.discountValue <= 0) {
      throw new Error('Fixed discount must be greater than zero.');
    }
    return writeTx((d) => {
      const existing = d
        .prepare<[string, string], { id: string }>(
          `SELECT id FROM storefront_coupons
           WHERE storefrontId=? AND code = ? COLLATE NOCASE AND deletedAt IS NULL`,
        )
        .get(storefrontId, code);
      if (existing) throw new Error(`Promo code “${code}” already exists.`);
      const now = nowISO();
      const coupon: StorefrontCoupon = {
        id: newId(),
        storeId,
        storefrontId,
        code,
        description: (input.description ?? '').trim().slice(0, 160),
        discountType: input.discountType,
        discountValue: Math.round(input.discountValue),
        minOrderCents: Math.max(0, Math.round(input.minOrderCents ?? 0)),
        maxUses: input.maxUses && input.maxUses > 0 ? Math.round(input.maxUses) : null,
        usedCount: 0,
        startsAt:
          input.startsAt && /^\d{4}-\d{2}-\d{2}$/.test(input.startsAt.trim())
            ? `${input.startsAt.trim()}T00:00:00.000Z`
            : input.startsAt || null,
        expiresAt:
          input.expiresAt && /^\d{4}-\d{2}-\d{2}$/.test(input.expiresAt.trim())
            ? `${input.expiresAt.trim()}T23:59:59.999Z`
            : input.expiresAt || null,
        active: 1,
        createdAt: now,
        updatedAt: now,
        deletedAt: null,
      };
      d.prepare(
        `INSERT INTO storefront_coupons(id,storeId,storefrontId,code,description,discountType,discountValue,minOrderCents,maxUses,usedCount,startsAt,expiresAt,active,createdAt,updatedAt)
         VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      ).run(
        coupon.id,
        coupon.storeId,
        coupon.storefrontId,
        coupon.code,
        coupon.description,
        coupon.discountType,
        coupon.discountValue,
        coupon.minOrderCents,
        coupon.maxUses,
        coupon.usedCount,
        coupon.startsAt,
        coupon.expiresAt,
        coupon.active,
        coupon.createdAt,
        coupon.updatedAt,
      );
      return { result: coupon, outbox: [couponOutbox(coupon)] };
    });
  },

  setCouponActive(storeId: string, couponId: string, active: boolean): StorefrontCoupon | undefined {
    return writeTx((d) => {
      const cur = d
        .prepare<[string, string], StorefrontCoupon>(
          'SELECT * FROM storefront_coupons WHERE storeId=? AND id=? AND deletedAt IS NULL',
        )
        .get(storeId, couponId);
      if (!cur) return { result: undefined, outbox: [] };
      const next: StorefrontCoupon = {
        ...cur,
        active: active ? 1 : 0,
        updatedAt: nowISO(),
      };
      d.prepare('UPDATE storefront_coupons SET active=?, updatedAt=? WHERE storeId=? AND id=?').run(
        next.active,
        next.updatedAt,
        storeId,
        couponId,
      );
      return { result: next, outbox: [couponOutbox(next)] };
    });
  },

  deleteCoupon(storeId: string, couponId: string): boolean {
    return writeTx((d) => {
      const cur = d
        .prepare<[string, string], StorefrontCoupon>(
          'SELECT * FROM storefront_coupons WHERE storeId=? AND id=? AND deletedAt IS NULL',
        )
        .get(storeId, couponId);
      if (!cur) return { result: false, outbox: [] };
      const deletedAt = nowISO();
      const next: StorefrontCoupon = { ...cur, deletedAt, updatedAt: deletedAt };
      d.prepare('UPDATE storefront_coupons SET deletedAt=?, updatedAt=? WHERE storeId=? AND id=?').run(
        deletedAt,
        deletedAt,
        storeId,
        couponId,
      );
      return {
        result: true,
        outbox: [{ op: 'soft_delete', collection: 'StorefrontCoupon', docId: couponId, payload: next }],
      };
    });
  },

  validateCoupon(
    storefrontId: string,
    code: string,
    subtotalCents: number,
  ): { valid: true; coupon: StorefrontCoupon; discountCents: number } | { valid: false; reason: string } {
    return evaluateCouponInTx(getDB(), storefrontId, code, subtotalCents);
  },

  createContact(input: {
    storeId: string;
    storefrontId: string;
    customerName: string;
    customerEmail: string;
    customerPhone?: string;
    subject?: string;
    message: string;
  }): StorefrontContact {
    return writeTx((d) => {
      const name = input.customerName.trim();
      const email = input.customerEmail.trim();
      const message = input.message.trim();
      if (!name) throw new Error('Name is required.');
      if (!email || !email.includes('@')) throw new Error('Valid email is required.');
      if (!message) throw new Error('Message is required.');

      const now = nowISO();
      const contact: StorefrontContact = {
        id: newId(),
        storeId: input.storeId,
        storefrontId: input.storefrontId,
        customerName: name,
        customerEmail: email,
        customerPhone: (input.customerPhone ?? '').trim(),
        subject: (input.subject ?? '').trim(),
        message,
        status: 'unread',
        createdAt: now,
        updatedAt: now,
        deletedAt: null,
      };

      d.prepare(
        `INSERT INTO storefront_contacts(id,storeId,storefrontId,customerName,customerEmail,customerPhone,subject,message,status,createdAt,updatedAt)
         VALUES(?,?,?,?,?,?,?,?,?,?,?)`,
      ).run(
        contact.id,
        contact.storeId,
        contact.storefrontId,
        contact.customerName,
        contact.customerEmail,
        contact.customerPhone,
        contact.subject,
        contact.message,
        contact.status,
        contact.createdAt,
        contact.updatedAt,
      );

      return {
        result: contact,
        outbox: [{ op: 'upsert', collection: 'StorefrontContact', docId: contact.id, payload: contact }],
      };
    });
  },

  listContacts(storeId: string): StorefrontContact[] {
    const d = getDB();
    return d
      .prepare<[string], StorefrontContact>(
        'SELECT * FROM storefront_contacts WHERE storeId=? AND deletedAt IS NULL ORDER BY createdAt DESC',
      )
      .all(storeId);
  },

  updateContactStatus(
    storeId: string,
    contactId: string,
    status: 'unread' | 'read' | 'replied',
  ): StorefrontContact | undefined {
    return writeTx((d) => {
      const cur = d
        .prepare<[string, string], StorefrontContact>(
          'SELECT * FROM storefront_contacts WHERE storeId=? AND id=? AND deletedAt IS NULL',
        )
        .get(storeId, contactId);
      if (!cur) return { result: undefined, outbox: [] };
      const next: StorefrontContact = {
        ...cur,
        status,
        updatedAt: nowISO(),
      };
      d.prepare('UPDATE storefront_contacts SET status=?, updatedAt=? WHERE storeId=? AND id=?').run(
        next.status,
        next.updatedAt,
        storeId,
        contactId,
      );
      return {
        result: next,
        outbox: [{ op: 'upsert', collection: 'StorefrontContact', docId: contactId, payload: next }],
      };
    });
  },

  replyToContact(
    storeId: string,
    contactId: string,
    actorId: string,
    replyNote: string,
  ): StorefrontContact | undefined {
    const cleanReply = replyNote.trim();
    if (!cleanReply) throw new Error('Enter a reply note or response.');
    return writeTx((d) => {
      const cur = d
        .prepare<[string, string], StorefrontContact>(
          'SELECT * FROM storefront_contacts WHERE storeId=? AND id=? AND deletedAt IS NULL',
        )
        .get(storeId, contactId);
      if (!cur) return { result: undefined, outbox: [] };
      const now = nowISO();
      const next: StorefrontContact = {
        ...cur,
        status: 'replied',
        replyNote: cleanReply,
        repliedById: actorId,
        repliedAt: now,
        updatedAt: now,
      };
      d.prepare(
        `UPDATE storefront_contacts
         SET status=?, replyNote=?, repliedById=?, repliedAt=?, updatedAt=?
         WHERE storeId=? AND id=?`,
      ).run(
        next.status,
        next.replyNote,
        next.repliedById,
        next.repliedAt,
        next.updatedAt,
        storeId,
        contactId,
      );
      return {
        result: next,
        outbox: [{ op: 'upsert', collection: 'StorefrontContact', docId: contactId, payload: next }],
      };
    });
  },

  deleteContact(storeId: string, contactId: string): StorefrontContact | undefined {
    return writeTx((d) => {
      const cur = d
        .prepare<[string, string], StorefrontContact>(
          'SELECT * FROM storefront_contacts WHERE storeId=? AND id=? AND deletedAt IS NULL',
        )
        .get(storeId, contactId);
      if (!cur) return { result: undefined, outbox: [] };
      const now = nowISO();
      const next: StorefrontContact = {
        ...cur,
        deletedAt: now,
        updatedAt: now,
      };
      d.prepare('UPDATE storefront_contacts SET deletedAt=?, updatedAt=? WHERE storeId=? AND id=?').run(
        now,
        now,
        storeId,
        contactId,
      );
      return {
        result: next,
        outbox: [{ op: 'soft_delete', collection: 'StorefrontContact', docId: contactId, payload: next }],
      };
    });
  },
};
