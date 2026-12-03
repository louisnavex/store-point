// Products repo (store-scoped).
import { getDB } from '../sqlite';
import {
  nowISO,
  type InventoryAudit,
  type Product,
  type ProductCategory,
  type ProductVariant,
} from '../../types';
import { newId } from '../../ids';
import { writeTx, type OutboxEntry } from './_tx';
import { recordInTx } from './audit.repo';

export interface CreateProductInput {
  sku: string;
  name: string;
  description?: string;
  categoryId?: string | null;
  costCents: number;
  sellCents: number;
  stockQty: number;
  lowStockThreshold?: number;
  active?: boolean;
  /** When false, this is a service: no stock tracking. Defaults to true. */
  trackStock?: boolean;
  images?: string[];
}

export interface UpdateProductInput {
  sku?: string;
  name?: string;
  description?: string;
  categoryId?: string | null;
  costCents?: number;
  sellCents?: number;
  stockQty?: number;
  lowStockThreshold?: number;
  active?: boolean;
  trackStock?: boolean;
  images?: string[];
}

export interface ProductVariantInput {
  id?: string;
  sku: string;
  name: string;
  priceDeltaCents: number;
  stockQty: number;
  active?: boolean;
}

export interface BulkCatalogRowInput {
  sku: string;
  name: string;
  description?: string;
  categoryName?: string;
  costCents?: number;
  sellCents: number;
  stockQty?: number;
  lowStockThreshold?: number;
  active?: boolean;
  trackStock?: boolean;
}

export const productsRepo = {
  list(storeId: string): Product[] {
    return getDB()
      .prepare<[string], Product>(
        `SELECT * FROM products WHERE storeId = ? AND deletedAt IS NULL
         ORDER BY active DESC, name COLLATE NOCASE ASC`,
      )
      .all(storeId);
  },

  search(storeId: string, query: string, limit = 20): Product[] {
    const q = `%${query.toLowerCase()}%`;
    return getDB()
      .prepare<[string, string, string, string, number], Product>(
        `SELECT * FROM products
         WHERE storeId = ? AND deletedAt IS NULL AND active = 1
           AND (LOWER(name) LIKE ? OR LOWER(sku) LIKE ? OR LOWER(description) LIKE ?)
         ORDER BY name ASC LIMIT ?`,
      )
      .all(storeId, q, q, q, limit);
  },

  byId(storeId: string, id: string): Product | undefined {
    return getDB()
      .prepare<[string, string], Product>(
        'SELECT * FROM products WHERE storeId = ? AND id = ? AND deletedAt IS NULL',
      )
      .get(storeId, id);
  },

  lowStock(storeId: string, limit = 10): Product[] {
    return getDB()
      .prepare<[string, number], Product>(
        `SELECT * FROM products
         WHERE storeId = ? AND deletedAt IS NULL AND active = 1
           AND trackStock = 1
           AND stockQty <= lowStockThreshold
         ORDER BY stockQty ASC LIMIT ?`,
      )
      .all(storeId, limit);
  },

  variantsForProduct(storeId: string, productId: string): ProductVariant[] {
    return getDB()
      .prepare<[string, string], ProductVariant>(
        `SELECT * FROM product_variants
         WHERE storeId = ? AND productId = ? AND deletedAt IS NULL
         ORDER BY active DESC, name COLLATE NOCASE ASC`,
      )
      .all(storeId, productId);
  },

  variantsForStore(storeId: string, activeOnly = false): ProductVariant[] {
    return getDB()
      .prepare<[string], ProductVariant>(
        `SELECT * FROM product_variants
         WHERE storeId = ? AND deletedAt IS NULL ${activeOnly ? 'AND active = 1' : ''}
         ORDER BY createdAt ASC`,
      )
      .all(storeId);
  },

  saveVariantsForProduct(
    storeId: string,
    productId: string,
    inputs: ProductVariantInput[],
  ): ProductVariant[] {
    return writeTx((d) => {
      const product = d
        .prepare<[string, string], Product>(
          'SELECT * FROM products WHERE storeId = ? AND id = ? AND deletedAt IS NULL',
        )
        .get(storeId, productId);
      if (!product) throw new Error('Product not found.');

      const existing = d
        .prepare<[string, string], ProductVariant>(
          'SELECT * FROM product_variants WHERE storeId = ? AND productId = ? AND deletedAt IS NULL',
        )
        .all(storeId, productId);
      const existingById = new Map(existing.map((v) => [v.id, v]));

      const cleanInputs: ProductVariantInput[] = [];
      const seenSkus = new Set<string>();
      for (const raw of inputs) {
        const sku = raw.sku.trim();
        const name = raw.name.trim();
        if (!sku || !name) throw new Error('Every variant needs a SKU and option name.');
        const skuKey = sku.toLowerCase();
        if (seenSkus.has(skuKey)) {
          throw new Error(`Duplicate variant SKU "${sku}".`);
        }
        seenSkus.add(skuKey);
        if (!Number.isInteger(raw.priceDeltaCents)) {
          throw new Error(`Invalid price adjustment for variant "${name}".`);
        }
        if (product.sellCents + raw.priceDeltaCents < 0) {
          throw new Error(`Variant "${name}" price adjustment cannot make price negative.`);
        }
        if (!Number.isInteger(raw.stockQty) || raw.stockQty < 0) {
          throw new Error(`Variant "${name}" stock must be zero or more.`);
        }
        cleanInputs.push({ ...raw, sku, name });
      }

      const outbox: OutboxEntry[] = [];
      const now = nowISO();
      const keptIds = new Set<string>();
      const saved: ProductVariant[] = [];

      for (const item of cleanInputs) {
        const match = item.id ? existingById.get(item.id) : undefined;
        const conflict = d
          .prepare<[string, string, string], { id: string }>(
            `SELECT id FROM product_variants
             WHERE storeId = ? AND sku = ? COLLATE NOCASE AND deletedAt IS NULL AND id != ?`,
          )
          .get(storeId, item.sku, match?.id ?? '');
        if (conflict) {
          throw new Error(`Variant SKU "${item.sku}" is already used in this store.`);
        }

        if (match) {
          keptIds.add(match.id);
          const updated: ProductVariant = {
            ...match,
            sku: item.sku,
            name: item.name,
            priceDeltaCents: item.priceDeltaCents,
            stockQty: item.stockQty,
            active: item.active === false ? 0 : 1,
            updatedAt: now,
          };
          d.prepare(
            `UPDATE product_variants
             SET sku=?, name=?, priceDeltaCents=?, stockQty=?, active=?, updatedAt=?
             WHERE id=? AND storeId=?`,
          ).run(
            updated.sku,
            updated.name,
            updated.priceDeltaCents,
            updated.stockQty,
            updated.active,
            updated.updatedAt,
            updated.id,
            storeId,
          );
          outbox.push({ op: 'upsert', collection: 'ProductVariant', docId: updated.id, payload: updated });
          saved.push(updated);
        } else {
          const created: ProductVariant = {
            id: newId(),
            storeId,
            productId,
            sku: item.sku,
            name: item.name,
            priceDeltaCents: item.priceDeltaCents,
            stockQty: item.stockQty,
            active: item.active === false ? 0 : 1,
            createdAt: now,
            updatedAt: now,
            deletedAt: null,
          };
          keptIds.add(created.id);
          d.prepare(
            `INSERT INTO product_variants(id,storeId,productId,sku,name,priceDeltaCents,stockQty,active,createdAt,updatedAt)
             VALUES(?,?,?,?,?,?,?,?,?,?)`,
          ).run(
            created.id,
            created.storeId,
            created.productId,
            created.sku,
            created.name,
            created.priceDeltaCents,
            created.stockQty,
            created.active,
            created.createdAt,
            created.updatedAt,
          );
          outbox.push({ op: 'upsert', collection: 'ProductVariant', docId: created.id, payload: created });
          saved.push(created);
        }
      }

      for (const old of existing) {
        if (!keptIds.has(old.id)) {
          const deleted: ProductVariant = { ...old, deletedAt: now, updatedAt: now };
          d.prepare('UPDATE product_variants SET deletedAt=?, updatedAt=? WHERE id=? AND storeId=?').run(
            now,
            now,
            old.id,
            storeId,
          );
          outbox.push({ op: 'soft_delete', collection: 'ProductVariant', docId: old.id, payload: deleted });
        }
      }

      return { result: saved, outbox };
    });
  },

  create(storeId: string, input: CreateProductInput): Product {
    return writeTx((d) => {
      const id = newId();
      const now = nowISO();
      const p: Product = {
        id,
        storeId,
        sku: input.sku.trim(),
        name: input.name.trim(),
        description: input.description ?? '',
        categoryId: input.categoryId ?? null,
        costCents: input.costCents,
        sellCents: input.sellCents,
        stockQty: input.stockQty,
        lowStockThreshold: input.lowStockThreshold ?? 5,
        active: input.active === false ? 0 : 1,
        trackStock: input.trackStock === false ? 0 : 1,
        onlinePublished: 1,
        onlineFeatured: 0,
        onlinePriceCents: null,
        onlineCompareAtCents: null,
        onlineImagesJson: JSON.stringify((input.images ?? []).slice(0, 6)),
        createdAt: now,
        updatedAt: now,
        deletedAt: null,
      };
      d.prepare(
        `INSERT INTO products(id,storeId,sku,name,description,categoryId,costCents,sellCents,stockQty,lowStockThreshold,active,trackStock,onlinePublished,onlineFeatured,onlinePriceCents,onlineCompareAtCents,onlineImagesJson,createdAt,updatedAt)
         VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      ).run(
        p.id,
        p.storeId,
        p.sku,
        p.name,
        p.description,
        p.categoryId,
        p.costCents,
        p.sellCents,
        p.stockQty,
        p.lowStockThreshold,
        p.active,
        p.trackStock,
        p.onlinePublished,
        p.onlineFeatured,
        p.onlinePriceCents,
        p.onlineCompareAtCents ?? null,
        p.onlineImagesJson,
        p.createdAt,
        p.updatedAt,
      );
      return {
        result: p,
        outbox: [{ op: 'upsert', collection: 'Product', docId: p.id, payload: p }],
      };
    });
  },

  update(storeId: string, id: string, patch: UpdateProductInput): Product | undefined {
    return writeTx((d) => {
      const cur = d
        .prepare<[string, string], Product>(
          'SELECT * FROM products WHERE storeId=? AND id=? AND deletedAt IS NULL',
        )
        .get(storeId, id);
      if (!cur) return { result: undefined, outbox: [] };
      const next: Product = {
        ...cur,
        sku: patch.sku ?? cur.sku,
        name: patch.name ?? cur.name,
        description: patch.description ?? cur.description,
        categoryId: patch.categoryId === undefined ? cur.categoryId : patch.categoryId,
        costCents: patch.costCents ?? cur.costCents,
        sellCents: patch.sellCents ?? cur.sellCents,
        // Stock is intentionally excluded: inventory movements must use adjustStock().
        lowStockThreshold: patch.lowStockThreshold ?? cur.lowStockThreshold,
        active: patch.active === undefined ? cur.active : patch.active ? 1 : 0,
        trackStock: patch.trackStock === undefined ? cur.trackStock : patch.trackStock ? 1 : 0,
        onlineImagesJson:
          patch.images === undefined
            ? cur.onlineImagesJson
            : JSON.stringify(patch.images.slice(0, 6)),
        updatedAt: nowISO(),
      };
      d.prepare(
        `UPDATE products
         SET sku=?, name=?, description=?, categoryId=?, costCents=?, sellCents=?, stockQty=?, lowStockThreshold=?, active=?, trackStock=?, onlineImagesJson=?, updatedAt=?
         WHERE id=?`,
      ).run(
        next.sku,
        next.name,
        next.description,
        next.categoryId,
        next.costCents,
        next.sellCents,
        next.stockQty,
        next.lowStockThreshold,
        next.active,
        next.trackStock,
        next.onlineImagesJson,
        next.updatedAt,
        id,
      );
      return {
        result: next,
        outbox: [{ op: 'upsert', collection: 'Product', docId: id, payload: next }],
      };
    });
  },

  /**
   * Atomically adjust stock by a delta and append an immutable, reasoned audit event.
   * Throws if it would go negative or the reason is missing.
   */
  adjustStock(storeId: string, id: string, delta: number, reason: string, actorId: string): Product | undefined {
    return writeTx((d) => {
      const member = d.prepare<[string, string], { userId: string }>(
        'SELECT userId FROM memberships WHERE storeId=? AND userId=? AND active=1 AND deletedAt IS NULL',
      ).get(storeId, actorId);
      if (!member) throw new Error('User is not an active member of this store.');
      const cur = d
        .prepare<[string, string], Product>(
          'SELECT * FROM products WHERE storeId=? AND id=? AND deletedAt IS NULL',
        )
        .get(storeId, id);
      if (!cur) return { result: undefined, outbox: [] };
      if (cur.trackStock === 0) throw new Error(`"${cur.name}" is a service and doesn't track stock.`);
      const cleanReason = reason.trim();
      if (!cleanReason) throw new Error('A reason is required for every stock adjustment.');
      if (!Number.isInteger(delta) || delta === 0) throw new Error('Stock adjustment must be a non-zero whole number.');
      const nextQty = cur.stockQty + delta;
      if (nextQty < 0) throw new Error(`Insufficient stock for ${cur.name}`);
      const now = nowISO();
      const next: Product = { ...cur, stockQty: nextQty, updatedAt: now };
      d.prepare('UPDATE products SET stockQty=?, updatedAt=? WHERE id=?').run(next.stockQty, next.updatedAt, id);
      const audit: InventoryAudit = {
        id: newId(),
        storeId,
        productId: id,
        actorId,
        delta,
        beforeQty: cur.stockQty,
        afterQty: nextQty,
        reason: cleanReason,
        createdAt: now,
      };
      d.prepare(
        `INSERT INTO inventory_audit(id,storeId,productId,actorId,delta,beforeQty,afterQty,reason,createdAt)
         VALUES(?,?,?,?,?,?,?,?,?)`,
      ).run(audit.id, audit.storeId, audit.productId, audit.actorId, audit.delta, audit.beforeQty, audit.afterQty, audit.reason, audit.createdAt);
      return {
        result: next,
        outbox: [
          { op: 'upsert', collection: 'Product', docId: id, payload: next },
          { op: 'upsert', collection: 'InventoryAudit', docId: audit.id, payload: audit },
        ],
      };
    });
  },

  /**
   * Atomic physical cycle count / stocktake: sets each counted tracked product
   * to `countedQty` and writes an immutable InventoryAudit row + AuditEvent.
   */
  batchStocktake(
    storeId: string,
    actorId: string,
    actorEmail: string | null,
    lines: Array<{ productId: string; countedQty: number }>,
    reason: string,
  ): { adjustedCount: number; totalDelta: number; audits: InventoryAudit[] } {
    const cleanReason = reason.trim() || 'Physical cycle count';
    return writeTx((d) => {
      const user = d
        .prepare<[string], { isRoot: number }>(
          'SELECT isRoot FROM users WHERE id=? AND deletedAt IS NULL',
        )
        .get(actorId);
      if (!user) throw new Error('User not found.');
      if (user.isRoot !== 1) {
        const member = d
          .prepare<[string, string], { userId: string }>(
            'SELECT userId FROM memberships WHERE storeId=? AND userId=? AND active=1 AND deletedAt IS NULL',
          )
          .get(storeId, actorId);
        if (!member) throw new Error('User is not an active member of this store.');
      }

      const now = nowISO();
      const outbox: OutboxEntry[] = [];
      const audits: InventoryAudit[] = [];
      let totalDelta = 0;

      const deduped = new Map<string, number>();
      for (const l of lines) {
        if (!Number.isInteger(l.countedQty) || l.countedQty < 0) {
          throw new Error('Counted stock quantities must be zero or positive whole numbers.');
        }
        deduped.set(l.productId, l.countedQty);
      }

      const insertAudit = d.prepare(
        `INSERT INTO inventory_audit(id,storeId,productId,actorId,delta,beforeQty,afterQty,reason,createdAt)
         VALUES(?,?,?,?,?,?,?,?,?)`,
      );

      for (const [productId, countedQty] of deduped.entries()) {
        const cur = d
          .prepare<[string, string], Product>(
            'SELECT * FROM products WHERE storeId=? AND id=? AND deletedAt IS NULL',
          )
          .get(storeId, productId);
        if (!cur) continue;
        if (cur.trackStock !== 1) {
          throw new Error(`"${cur.name}" is a service and cannot be stocktaken.`);
        }
        const delta = countedQty - cur.stockQty;
        if (delta === 0) continue;

        const next: Product = { ...cur, stockQty: countedQty, updatedAt: now };
        d.prepare('UPDATE products SET stockQty=?, updatedAt=? WHERE id=?').run(
          next.stockQty,
          now,
          cur.id,
        );
        outbox.push({ op: 'upsert', collection: 'Product', docId: cur.id, payload: next });

        const invAudit: InventoryAudit = {
          id: newId(),
          storeId,
          productId: cur.id,
          actorId,
          delta,
          beforeQty: cur.stockQty,
          afterQty: countedQty,
          reason: `Stocktake: ${cleanReason}`,
          createdAt: now,
        };
        insertAudit.run(
          invAudit.id,
          invAudit.storeId,
          invAudit.productId,
          invAudit.actorId,
          invAudit.delta,
          invAudit.beforeQty,
          invAudit.afterQty,
          invAudit.reason,
          invAudit.createdAt,
        );
        outbox.push({ op: 'upsert', collection: 'InventoryAudit', docId: invAudit.id, payload: invAudit });
        audits.push(invAudit);
        totalDelta += delta;
      }

      if (audits.length > 0) {
        const evt = recordInTx(d, {
          storeId,
          actorId,
          actorEmail,
          action: 'product.stocktake',
          entityType: 'Store',
          entityId: storeId,
          metadata: {
            adjustedCount: audits.length,
            totalDelta,
            reason: cleanReason,
          },
        });
        outbox.push(evt.outbox);
      }

      return {
        result: { adjustedCount: audits.length, totalDelta, audits },
        outbox,
      };
    });
  },

  /**
   * Bulk CSV catalog import/upsert by SKU within one store.
   * Preserves existing cost when `!canWriteCost`, and writes InventoryAudit rows
   * if existing stock is explicitly changed.
   */
  bulkUpsertCatalog(
    storeId: string,
    actorId: string,
    actorEmail: string | null,
    rows: BulkCatalogRowInput[],
    canWriteCost: boolean,
  ): { createdCount: number; updatedCount: number } {
    if (rows.length === 0) throw new Error('No product rows to import.');
    if (rows.length > 1000) throw new Error('Import is limited to 1,000 rows at a time.');

    return writeTx((d) => {
      const now = nowISO();
      const outbox: OutboxEntry[] = [];
      let createdCount = 0;
      let updatedCount = 0;

      const resolveCategoryId = (categoryName?: string): string | null | undefined => {
        if (categoryName === undefined) return undefined;
        const clean = categoryName.trim();
        if (!clean) return null;
        const existing = d
          .prepare<[string, string], ProductCategory>(
            `SELECT * FROM product_categories
             WHERE storeId=? AND name=? COLLATE NOCASE AND deletedAt IS NULL LIMIT 1`,
          )
          .get(storeId, clean);
        if (existing) return existing.id;
        const pos = d
          .prepare<[string], { next: number }>(
            'SELECT COALESCE(MAX(position), -1) + 1 AS next FROM product_categories WHERE storeId=?',
          )
          .get(storeId);
        const cat: ProductCategory = {
          id: newId(),
          storeId,
          name: clean,
          description: '',
          parentId: null,
          position: Number(pos?.next ?? 0),
          createdAt: now,
          updatedAt: now,
          deletedAt: null,
        };
        d.prepare(
          `INSERT INTO product_categories(id,storeId,name,description,parentId,position,createdAt,updatedAt)
           VALUES(?,?,?,?,?,?,?,?)`,
        ).run(cat.id, cat.storeId, cat.name, cat.description, cat.parentId, cat.position, cat.createdAt, cat.updatedAt);
        outbox.push({ op: 'upsert', collection: 'ProductCategory', docId: cat.id, payload: cat });
        return cat.id;
      };

      const seenSkus = new Set<string>();
      for (let idx = 0; idx < rows.length; idx += 1) {
        const r = rows[idx]!;
        const sku = r.sku.trim();
        const name = r.name.trim();
        if (!sku || !name) {
          throw new Error(`Row ${idx + 1}: SKU and Name are required.`);
        }
        if (seenSkus.has(sku.toLowerCase())) {
          throw new Error(`Duplicate SKU "${sku}" in CSV file.`);
        }
        seenSkus.add(sku.toLowerCase());
        if (!Number.isInteger(r.sellCents) || r.sellCents < 0) {
          throw new Error(`Row ${idx + 1} (${sku}): invalid selling price.`);
        }
        if (r.costCents !== undefined && (!Number.isInteger(r.costCents) || r.costCents < 0)) {
          throw new Error(`Row ${idx + 1} (${sku}): invalid cost price.`);
        }
        if (r.stockQty !== undefined && (!Number.isInteger(r.stockQty) || r.stockQty < 0)) {
          throw new Error(`Row ${idx + 1} (${sku}): stock must be zero or a positive whole number.`);
        }

        const catId = resolveCategoryId(r.categoryName);
        const existing = d
          .prepare<[string, string], Product>(
            'SELECT * FROM products WHERE storeId=? AND sku=? COLLATE NOCASE AND deletedAt IS NULL',
          )
          .get(storeId, sku);

        if (existing) {
          const trackStock = r.trackStock === undefined ? existing.trackStock : r.trackStock ? 1 : 0;
          const targetStock =
            trackStock === 1 && r.stockQty !== undefined ? r.stockQty : existing.stockQty;
          const next: Product = {
            ...existing,
            sku,
            name,
            description: r.description ?? existing.description,
            categoryId: catId === undefined ? existing.categoryId : catId,
            costCents: canWriteCost && r.costCents !== undefined ? r.costCents : existing.costCents,
            sellCents: r.sellCents,
            stockQty: targetStock,
            lowStockThreshold: r.lowStockThreshold ?? existing.lowStockThreshold,
            active: r.active === undefined ? existing.active : r.active ? 1 : 0,
            trackStock,
            updatedAt: now,
          };
          d.prepare(
            `UPDATE products
             SET sku=?, name=?, description=?, categoryId=?, costCents=?, sellCents=?, stockQty=?, lowStockThreshold=?, active=?, trackStock=?, updatedAt=?
             WHERE id=?`,
          ).run(
            next.sku,
            next.name,
            next.description,
            next.categoryId,
            next.costCents,
            next.sellCents,
            next.stockQty,
            next.lowStockThreshold,
            next.active,
            next.trackStock,
            next.updatedAt,
            existing.id,
          );
          outbox.push({ op: 'upsert', collection: 'Product', docId: next.id, payload: next });

          if (targetStock !== existing.stockQty && trackStock === 1) {
            const invAudit: InventoryAudit = {
              id: newId(),
              storeId,
              productId: existing.id,
              actorId,
              delta: targetStock - existing.stockQty,
              beforeQty: existing.stockQty,
              afterQty: targetStock,
              reason: 'CSV catalog import',
              createdAt: now,
            };
            d.prepare(
              `INSERT INTO inventory_audit(id,storeId,productId,actorId,delta,beforeQty,afterQty,reason,createdAt)
               VALUES(?,?,?,?,?,?,?,?,?)`,
            ).run(
              invAudit.id,
              invAudit.storeId,
              invAudit.productId,
              invAudit.actorId,
              invAudit.delta,
              invAudit.beforeQty,
              invAudit.afterQty,
              invAudit.reason,
              invAudit.createdAt,
            );
            outbox.push({ op: 'upsert', collection: 'InventoryAudit', docId: invAudit.id, payload: invAudit });
          }
          updatedCount += 1;
        } else {
          const trackStock: 0 | 1 = r.trackStock === false ? 0 : 1;
          const p: Product = {
            id: newId(),
            storeId,
            sku,
            name,
            description: r.description ?? '',
            categoryId: catId ?? null,
            costCents: canWriteCost ? (r.costCents ?? 0) : 0,
            sellCents: r.sellCents,
            stockQty: trackStock === 1 ? (r.stockQty ?? 0) : 0,
            lowStockThreshold: r.lowStockThreshold ?? 5,
            active: r.active === false ? 0 : 1,
            trackStock,
            onlinePublished: 1,
            onlineFeatured: 0,
            onlinePriceCents: null,
            onlineCompareAtCents: null,
            onlineImagesJson: '[]',
            createdAt: now,
            updatedAt: now,
            deletedAt: null,
          };
          d.prepare(
            `INSERT INTO products(id,storeId,sku,name,description,categoryId,costCents,sellCents,stockQty,lowStockThreshold,active,trackStock,onlinePublished,onlineFeatured,onlinePriceCents,onlineCompareAtCents,onlineImagesJson,createdAt,updatedAt)
             VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
          ).run(
            p.id,
            p.storeId,
            p.sku,
            p.name,
            p.description,
            p.categoryId,
            p.costCents,
            p.sellCents,
            p.stockQty,
            p.lowStockThreshold,
            p.active,
            p.trackStock,
            p.onlinePublished,
            p.onlineFeatured,
            p.onlinePriceCents,
            p.onlineCompareAtCents ?? null,
            p.onlineImagesJson,
            p.createdAt,
            p.updatedAt,
          );
          outbox.push({ op: 'upsert', collection: 'Product', docId: p.id, payload: p });
          createdCount += 1;
        }
      }

      const evt = recordInTx(d, {
        storeId,
        actorId,
        actorEmail,
        action: 'product.bulk_import',
        entityType: 'Store',
        entityId: storeId,
        metadata: { createdCount, updatedCount, totalRows: rows.length },
      });
      outbox.push(evt.outbox);

      return { result: { createdCount, updatedCount }, outbox };
    });
  },

  inventoryAudit(storeId: string, productId?: string, limit = 100): InventoryAudit[] {
    const capped = Math.min(Math.max(limit, 1), 500);
    return productId
      ? getDB().prepare<[string, string, number], InventoryAudit>(
          'SELECT * FROM inventory_audit WHERE storeId=? AND productId=? ORDER BY createdAt DESC LIMIT ?',
        ).all(storeId, productId, capped)
      : getDB().prepare<[string, number], InventoryAudit>(
          'SELECT * FROM inventory_audit WHERE storeId=? ORDER BY createdAt DESC LIMIT ?',
        ).all(storeId, capped);
  },

  /** Publish or hide a product on the store's public storefront. */
  setOnlinePublished(storeId: string, id: string, published: boolean): Product | undefined {
    return writeTx((d) => {
      const cur = d
        .prepare<[string, string], Product>(
          'SELECT * FROM products WHERE storeId=? AND id=? AND deletedAt IS NULL',
        )
        .get(storeId, id);
      if (!cur) return { result: undefined, outbox: [] };
      const next: Product = { ...cur, onlinePublished: published ? 1 : 0, updatedAt: nowISO() };
      d.prepare('UPDATE products SET onlinePublished=?, updatedAt=? WHERE storeId=? AND id=?').run(
        next.onlinePublished,
        next.updatedAt,
        storeId,
        id,
      );
      return {
        result: next,
        outbox: [{ op: 'upsert', collection: 'Product', docId: id, payload: next }],
      };
    });
  },

  /** Highlight or unhighlight a product in the public featured collection. */
  setOnlineFeatured(storeId: string, id: string, featured: boolean): Product | undefined {
    return writeTx((d) => {
      const cur = d
        .prepare<[string, string], Product>(
          'SELECT * FROM products WHERE storeId=? AND id=? AND deletedAt IS NULL',
        )
        .get(storeId, id);
      if (!cur) return { result: undefined, outbox: [] };
      const next: Product = { ...cur, onlineFeatured: featured ? 1 : 0, updatedAt: nowISO() };
      d.prepare('UPDATE products SET onlineFeatured=?, updatedAt=? WHERE storeId=? AND id=?').run(
        next.onlineFeatured,
        next.updatedAt,
        storeId,
        id,
      );
      return {
        result: next,
        outbox: [{ op: 'upsert', collection: 'Product', docId: id, payload: next }],
      };
    });
  },

  /** Replace a product's storefront image gallery URLs without altering pricing. */
  setOnlineImages(storeId: string, id: string, images: string[]): Product | undefined {
    return writeTx((d) => {
      const cur = d
        .prepare<[string, string], Product>(
          'SELECT * FROM products WHERE storeId=? AND id=? AND deletedAt IS NULL',
        )
        .get(storeId, id);
      if (!cur) return { result: undefined, outbox: [] };
      const next: Product = {
        ...cur,
        onlineImagesJson: JSON.stringify(images.slice(0, 6)),
        updatedAt: nowISO(),
      };
      d.prepare('UPDATE products SET onlineImagesJson=?, updatedAt=? WHERE storeId=? AND id=?').run(
        next.onlineImagesJson,
        next.updatedAt,
        storeId,
        id,
      );
      return {
        result: next,
        outbox: [{ op: 'upsert', collection: 'Product', docId: id, payload: next }],
      };
    });
  },

  softDelete(storeId: string, id: string): void {
    writeTx((d) => {
      const now = nowISO();
      d.prepare(
        'UPDATE products SET deletedAt=?, updatedAt=? WHERE storeId=? AND id=?',
      ).run(now, now, storeId, id);
      return {
        result: undefined,
        outbox: [
          {
            op: 'soft_delete',
            collection: 'Product',
            docId: id,
            payload: { id, storeId, deletedAt: now },
          },
        ],
      };
    });
  },
};
