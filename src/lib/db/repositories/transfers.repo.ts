// Inter-store stock transfers & catalog sharing repository.
// Every cross-store mutation verifies the actor's active membership and RBAC
// permission in BOTH stores inside a single SQLite write transaction.
import type { Database as DB } from 'better-sqlite3';
import { getDB } from '../sqlite';
import { newId } from '../../ids';
import { writeTx, type OutboxEntry } from './_tx';
import { recordInTx } from './audit.repo';
import { can, Permission, rolesOf, type PermissionKey } from '../../rbac';
import {
  nowISO,
  type InventoryAudit,
  type Product,
  type ProductCategory,
  type Role,
  type StockTransfer,
  type StockTransferItem,
  type Store,
} from '../../types';

export interface TransferLineInput {
  fromProductId: string;
  qty: number;
}

export interface CreateTransferInput {
  fromStoreId: string;
  toStoreId: string;
  actorId: string;
  note?: string;
  autoCreateMissing?: boolean;
  lines: TransferLineInput[];
}

export interface TransferWithDetails extends StockTransfer {
  fromStoreName: string;
  toStoreName: string;
  actorName: string;
  items: StockTransferItem[];
}

export interface CloneProductsInput {
  fromStoreId: string;
  toStoreId: string;
  actorId: string;
  productIds: string[];
}

export interface CloneProductsResult {
  createdCount: number;
  skippedCount: number;
  createdSkus: string[];
}

export interface NetworkStockLevel {
  sku: string;
  storeId: string;
  storeName: string;
  productId: string;
  stockQty: number;
  trackStock: 0 | 1;
  active: 0 | 1;
}

function actorRolesInTx(d: DB, storeId: string, actorId: string): Role[] | undefined {
  const user = d
    .prepare<[string], { isRoot: number }>(
      'SELECT isRoot FROM users WHERE id=? AND deletedAt IS NULL',
    )
    .get(actorId);
  if (!user) return undefined;
  if (user.isRoot === 1) return ['ROOT_ADMIN'];
  const membership = d
    .prepare<[string, string], { role: Role; rolesJson: string | null }>(
      `SELECT role, rolesJson FROM memberships
       WHERE storeId=? AND userId=? AND active=1 AND deletedAt IS NULL`,
    )
    .get(storeId, actorId);
  if (!membership) return undefined;
  return rolesOf(membership);
}

function assertStorePermissionInTx(
  d: DB,
  storeId: string,
  actorId: string,
  perm: PermissionKey,
  label: string,
): Role[] {
  const roles = actorRolesInTx(d, storeId, actorId);
  if (!roles || !can(roles, perm)) {
    throw new Error(`You do not have permission to ${label}.`);
  }
  return roles;
}

/**
 * Find or clone a category hierarchy (root + optional subcategory) into a target
 * store by matching names case-insensitively. Runs inside an open transaction.
 */
function resolveTargetCategoryInTx(
  d: DB,
  fromStoreId: string,
  toStoreId: string,
  sourceCategoryId: string | null,
  outbox: OutboxEntry[],
): string | null {
  if (!sourceCategoryId) return null;
  const srcCat = d
    .prepare<[string, string], ProductCategory>(
      'SELECT * FROM product_categories WHERE storeId=? AND id=? AND deletedAt IS NULL',
    )
    .get(fromStoreId, sourceCategoryId);
  if (!srcCat) return null;

  let targetParentId: string | null = null;
  if (srcCat.parentId) {
    targetParentId = resolveTargetCategoryInTx(d, fromStoreId, toStoreId, srcCat.parentId, outbox);
  }

  const existing = d
    .prepare<[string, string, string | null], ProductCategory>(
      `SELECT * FROM product_categories
       WHERE storeId=? AND name=? COLLATE NOCASE AND COALESCE(parentId, '') = COALESCE(?, '') AND deletedAt IS NULL`,
    )
    .get(toStoreId, srcCat.name, targetParentId);
  if (existing) return existing.id;

  const positionRow = d
    .prepare<[string], { next: number }>(
      'SELECT COALESCE(MAX(position), -1) + 1 AS next FROM product_categories WHERE storeId=?',
    )
    .get(toStoreId);
  const now = nowISO();
  const created: ProductCategory = {
    id: newId(),
    storeId: toStoreId,
    name: srcCat.name,
    description: srcCat.description,
    parentId: targetParentId,
    position: Number(positionRow?.next ?? 0),
    createdAt: now,
    updatedAt: now,
    deletedAt: null,
  };
  d.prepare(
    `INSERT INTO product_categories(id,storeId,name,description,parentId,position,createdAt,updatedAt)
     VALUES(?,?,?,?,?,?,?,?)`,
  ).run(
    created.id,
    created.storeId,
    created.name,
    created.description,
    created.parentId,
    created.position,
    created.createdAt,
    created.updatedAt,
  );
  outbox.push({ op: 'upsert', collection: 'ProductCategory', docId: created.id, payload: created });
  return created.id;
}

function generateTransferNumber(d: DB): string {
  const row = d
    .prepare<[], { cnt: number }>('SELECT COUNT(*) AS cnt FROM stock_transfers')
    .get();
  const seq = Number(row?.cnt ?? 0) + 1;
  const rand = newId().slice(0, 4).toUpperCase();
  return `TRF-${String(seq).padStart(4, '0')}-${rand}`;
}

export const transfersRepo = {
  /**
   * Atomically transfer stock from one store to another.
   * Requires StockAdjust in BOTH stores (and ProductsWrite in destination if
   * auto-creating missing SKUs).
   */
  transferStock(input: CreateTransferInput): TransferWithDetails {
    if (input.fromStoreId === input.toStoreId) {
      throw new Error('Source and destination stores must be different.');
    }
    if (!input.lines || input.lines.length === 0) {
      throw new Error('Select at least one product to transfer.');
    }

    // Deduplicate lines by productId cleanly before running tx.
    const mergedMap = new Map<string, number>();
    for (const line of input.lines) {
      if (!Number.isInteger(line.qty) || line.qty <= 0) {
        throw new Error('Transfer quantities must be positive whole numbers.');
      }
      mergedMap.set(line.fromProductId, (mergedMap.get(line.fromProductId) ?? 0) + line.qty);
    }

    return writeTx((d) => {
      const fromStore = d
        .prepare<[string], Store>('SELECT * FROM stores WHERE id=? AND deletedAt IS NULL')
        .get(input.fromStoreId);
      const toStore = d
        .prepare<[string], Store>('SELECT * FROM stores WHERE id=? AND deletedAt IS NULL')
        .get(input.toStoreId);
      if (!fromStore || !toStore) throw new Error('Store not found.');

      const fromRoles = assertStorePermissionInTx(
        d,
        input.fromStoreId,
        input.actorId,
        Permission.StockAdjust,
        `adjust stock in ${fromStore.name}`,
      );
      const toRoles = assertStorePermissionInTx(
        d,
        input.toStoreId,
        input.actorId,
        Permission.StockAdjust,
        `receive stock in ${toStore.name}`,
      );
      const canCreateDest = can(toRoles, Permission.ProductsWrite);
      const canCopyCost = can(fromRoles, Permission.ProductsReadCost);

      const actor = d
        .prepare<[string], { id: string; name: string; email: string }>(
          'SELECT id, name, email FROM users WHERE id=? AND deletedAt IS NULL',
        )
        .get(input.actorId);
      if (!actor) throw new Error('User not found.');

      const outbox: OutboxEntry[] = [];
      const now = nowISO();
      const transferId = newId();
      const number = generateTransferNumber(d);
      const cleanNote = (input.note ?? '').trim();

      let totalQty = 0;
      let totalCostCents = 0;
      const items: StockTransferItem[] = [];

      for (const [fromProductId, qty] of mergedMap.entries()) {
        const src = d
          .prepare<[string, string], Product>(
            'SELECT * FROM products WHERE storeId=? AND id=? AND deletedAt IS NULL',
          )
          .get(input.fromStoreId, fromProductId);
        if (!src) throw new Error('Source product not found.');
        if (src.trackStock === 0) {
          throw new Error(`"${src.name}" is a service and cannot be transferred.`);
        }
        if (src.stockQty < qty) {
          throw new Error(
            `Insufficient stock for "${src.name}" in ${fromStore.name} (${src.stockQty} available, ${qty} requested).`,
          );
        }

        let dest = d
          .prepare<[string, string], Product>(
            'SELECT * FROM products WHERE storeId=? AND sku=? COLLATE NOCASE AND deletedAt IS NULL',
          )
          .get(input.toStoreId, src.sku);

        if (!dest) {
          if (!input.autoCreateMissing) {
            throw new Error(
              `SKU "${src.sku}" (${src.name}) does not exist in ${toStore.name}. Enable auto-create or copy the product first.`,
            );
          }
          if (!canCreateDest) {
            throw new Error(
              `You need product write access in ${toStore.name} to auto-create SKU "${src.sku}".`,
            );
          }
          const targetCategoryId = resolveTargetCategoryInTx(
            d,
            input.fromStoreId,
            input.toStoreId,
            src.categoryId,
            outbox,
          );
          const createdDest: Product = {
            id: newId(),
            storeId: input.toStoreId,
            sku: src.sku,
            name: src.name,
            description: src.description,
            categoryId: targetCategoryId,
            costCents: canCopyCost ? src.costCents : 0,
            sellCents: src.sellCents,
            stockQty: 0,
            lowStockThreshold: src.lowStockThreshold,
            active: 1,
            trackStock: 1,
            onlinePublished: src.onlinePublished,
            onlineFeatured: 0,
            onlinePriceCents: src.onlinePriceCents,
            onlineCompareAtCents: src.onlineCompareAtCents ?? null,
            onlineImagesJson: src.onlineImagesJson,
            createdAt: now,
            updatedAt: now,
            deletedAt: null,
          };
          d.prepare(
            `INSERT INTO products(id,storeId,sku,name,description,categoryId,costCents,sellCents,stockQty,lowStockThreshold,active,trackStock,onlinePublished,onlineFeatured,onlinePriceCents,onlineCompareAtCents,onlineImagesJson,createdAt,updatedAt)
             VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
          ).run(
            createdDest.id,
            createdDest.storeId,
            createdDest.sku,
            createdDest.name,
            createdDest.description,
            createdDest.categoryId,
            createdDest.costCents,
            createdDest.sellCents,
            createdDest.stockQty,
            createdDest.lowStockThreshold,
            createdDest.active,
            createdDest.trackStock,
            createdDest.onlinePublished,
            createdDest.onlineFeatured,
            createdDest.onlinePriceCents,
            createdDest.onlineCompareAtCents ?? null,
            createdDest.onlineImagesJson,
            createdDest.createdAt,
            createdDest.updatedAt,
          );
          dest = createdDest;
        }

        if (dest.trackStock === 0) {
          throw new Error(`Destination SKU "${dest.sku}" in ${toStore.name} is marked as a service.`);
        }

        const nextSrcQty = src.stockQty - qty;
        const nextDestQty = dest.stockQty + qty;
        const nextSrc: Product = { ...src, stockQty: nextSrcQty, updatedAt: now };
        const nextDest: Product = { ...dest, stockQty: nextDestQty, updatedAt: now };

        d.prepare('UPDATE products SET stockQty=?, updatedAt=? WHERE id=?').run(nextSrcQty, now, src.id);
        d.prepare('UPDATE products SET stockQty=?, updatedAt=? WHERE id=?').run(nextDestQty, now, dest.id);
        outbox.push({ op: 'upsert', collection: 'Product', docId: src.id, payload: nextSrc });
        outbox.push({ op: 'upsert', collection: 'Product', docId: dest.id, payload: nextDest });

        const reasonOut = `Transfer ${number} out to ${toStore.name}${cleanNote ? `: ${cleanNote}` : ''}`;
        const reasonIn = `Transfer ${number} in from ${fromStore.name}${cleanNote ? `: ${cleanNote}` : ''}`;

        const auditOut: InventoryAudit = {
          id: newId(),
          storeId: input.fromStoreId,
          productId: src.id,
          actorId: input.actorId,
          delta: -qty,
          beforeQty: src.stockQty,
          afterQty: nextSrcQty,
          reason: reasonOut,
          createdAt: now,
        };
        const auditIn: InventoryAudit = {
          id: newId(),
          storeId: input.toStoreId,
          productId: dest.id,
          actorId: input.actorId,
          delta: qty,
          beforeQty: dest.stockQty,
          afterQty: nextDestQty,
          reason: reasonIn,
          createdAt: now,
        };

        const insertAudit = d.prepare(
          `INSERT INTO inventory_audit(id,storeId,productId,actorId,delta,beforeQty,afterQty,reason,createdAt)
           VALUES(?,?,?,?,?,?,?,?,?)`,
        );
        insertAudit.run(
          auditOut.id,
          auditOut.storeId,
          auditOut.productId,
          auditOut.actorId,
          auditOut.delta,
          auditOut.beforeQty,
          auditOut.afterQty,
          auditOut.reason,
          auditOut.createdAt,
        );
        insertAudit.run(
          auditIn.id,
          auditIn.storeId,
          auditIn.productId,
          auditIn.actorId,
          auditIn.delta,
          auditIn.beforeQty,
          auditIn.afterQty,
          auditIn.reason,
          auditIn.createdAt,
        );
        outbox.push({ op: 'upsert', collection: 'InventoryAudit', docId: auditOut.id, payload: auditOut });
        outbox.push({ op: 'upsert', collection: 'InventoryAudit', docId: auditIn.id, payload: auditIn });

        const item: StockTransferItem = {
          id: newId(),
          transferId,
          fromProductId: src.id,
          toProductId: dest.id,
          sku: src.sku,
          productName: src.name,
          qty,
          unitCostCents: src.costCents,
        };
        items.push(item);
        totalQty += qty;
        totalCostCents += src.costCents * qty;
      }

      const transfer: StockTransfer = {
        id: transferId,
        number,
        fromStoreId: input.fromStoreId,
        toStoreId: input.toStoreId,
        actorId: input.actorId,
        status: 'completed',
        note: cleanNote,
        totalQty,
        totalCostCents,
        createdAt: now,
      };

      d.prepare(
        `INSERT INTO stock_transfers(id,number,fromStoreId,toStoreId,actorId,status,note,totalQty,totalCostCents,createdAt)
         VALUES(?,?,?,?,?,?,?,?,?,?)`,
      ).run(
        transfer.id,
        transfer.number,
        transfer.fromStoreId,
        transfer.toStoreId,
        transfer.actorId,
        transfer.status,
        transfer.note,
        transfer.totalQty,
        transfer.totalCostCents,
        transfer.createdAt,
      );
      outbox.push({ op: 'upsert', collection: 'StockTransfer', docId: transfer.id, payload: transfer });

      const insertItem = d.prepare(
        `INSERT INTO stock_transfer_items(id,transferId,fromProductId,toProductId,sku,productName,qty,unitCostCents)
         VALUES(?,?,?,?,?,?,?,?)`,
      );
      for (const item of items) {
        insertItem.run(
          item.id,
          item.transferId,
          item.fromProductId,
          item.toProductId,
          item.sku,
          item.productName,
          item.qty,
          item.unitCostCents,
        );
        outbox.push({ op: 'upsert', collection: 'StockTransferItem', docId: item.id, payload: item });
      }

      const outAudit = recordInTx(d, {
        storeId: input.fromStoreId,
        actorId: actor.id,
        actorEmail: actor.email,
        action: 'inventory.transfer_out',
        entityType: 'StockTransfer',
        entityId: transfer.id,
        metadata: { number, toStore: toStore.name, totalQty, skus: items.map((i) => `${i.sku}×${i.qty}`).join(', ') },
      });
      const inAudit = recordInTx(d, {
        storeId: input.toStoreId,
        actorId: actor.id,
        actorEmail: actor.email,
        action: 'inventory.transfer_in',
        entityType: 'StockTransfer',
        entityId: transfer.id,
        metadata: { number, fromStore: fromStore.name, totalQty, skus: items.map((i) => `${i.sku}×${i.qty}`).join(', ') },
      });
      outbox.push(outAudit.outbox, inAudit.outbox);

      return {
        result: {
          ...transfer,
          fromStoreName: fromStore.name,
          toStoreName: toStore.name,
          actorName: actor.name,
          items,
        },
        outbox,
      };
    });
  },

  /**
   * Copy product catalog definitions (SKU, pricing, description, category, images)
   * from one store to another without creating phantom stock (new products start at 0 qty).
   */
  cloneProducts(input: CloneProductsInput): CloneProductsResult {
    if (input.fromStoreId === input.toStoreId) {
      throw new Error('Source and destination stores must be different.');
    }
    const uniqueIds = Array.from(new Set(input.productIds)).filter(Boolean);
    if (uniqueIds.length === 0) {
      throw new Error('Select at least one product to copy.');
    }

    return writeTx((d) => {
      const fromStore = d
        .prepare<[string], Store>('SELECT * FROM stores WHERE id=? AND deletedAt IS NULL')
        .get(input.fromStoreId);
      const toStore = d
        .prepare<[string], Store>('SELECT * FROM stores WHERE id=? AND deletedAt IS NULL')
        .get(input.toStoreId);
      if (!fromStore || !toStore) throw new Error('Store not found.');

      const fromRoles = assertStorePermissionInTx(
        d,
        input.fromStoreId,
        input.actorId,
        Permission.ProductsRead,
        `read catalog in ${fromStore.name}`,
      );
      assertStorePermissionInTx(
        d,
        input.toStoreId,
        input.actorId,
        Permission.ProductsWrite,
        `write catalog in ${toStore.name}`,
      );
      const canCopyCost = can(fromRoles, Permission.ProductsReadCost);

      const actor = d
        .prepare<[string], { id: string; email: string }>(
          'SELECT id, email FROM users WHERE id=? AND deletedAt IS NULL',
        )
        .get(input.actorId);
      if (!actor) throw new Error('User not found.');

      const outbox: OutboxEntry[] = [];
      const now = nowISO();
      let createdCount = 0;
      let skippedCount = 0;
      const createdSkus: string[] = [];

      for (const productId of uniqueIds) {
        const src = d
          .prepare<[string, string], Product>(
            'SELECT * FROM products WHERE storeId=? AND id=? AND deletedAt IS NULL',
          )
          .get(input.fromStoreId, productId);
        if (!src) continue;

        const existing = d
          .prepare<[string, string], { id: string }>(
            'SELECT id FROM products WHERE storeId=? AND sku=? COLLATE NOCASE AND deletedAt IS NULL',
          )
          .get(input.toStoreId, src.sku);
        if (existing) {
          skippedCount += 1;
          continue;
        }

        const targetCategoryId = resolveTargetCategoryInTx(
          d,
          input.fromStoreId,
          input.toStoreId,
          src.categoryId,
          outbox,
        );

        const created: Product = {
          id: newId(),
          storeId: input.toStoreId,
          sku: src.sku,
          name: src.name,
          description: src.description,
          categoryId: targetCategoryId,
          costCents: canCopyCost ? src.costCents : 0,
          sellCents: src.sellCents,
          stockQty: 0,
          lowStockThreshold: src.lowStockThreshold,
          active: src.active,
          trackStock: src.trackStock,
          onlinePublished: src.onlinePublished,
          onlineFeatured: 0,
          onlinePriceCents: src.onlinePriceCents,
          onlineCompareAtCents: src.onlineCompareAtCents ?? null,
          onlineImagesJson: src.onlineImagesJson,
          createdAt: now,
          updatedAt: now,
          deletedAt: null,
        };
        d.prepare(
          `INSERT INTO products(id,storeId,sku,name,description,categoryId,costCents,sellCents,stockQty,lowStockThreshold,active,trackStock,onlinePublished,onlineFeatured,onlinePriceCents,onlineCompareAtCents,onlineImagesJson,createdAt,updatedAt)
           VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        ).run(
          created.id,
          created.storeId,
          created.sku,
          created.name,
          created.description,
          created.categoryId,
          created.costCents,
          created.sellCents,
          created.stockQty,
          created.lowStockThreshold,
          created.active,
          created.trackStock,
          created.onlinePublished,
          created.onlineFeatured,
          created.onlinePriceCents,
          created.onlineCompareAtCents ?? null,
          created.onlineImagesJson,
          created.createdAt,
          created.updatedAt,
        );
        outbox.push({ op: 'upsert', collection: 'Product', docId: created.id, payload: created });
        createdCount += 1;
        createdSkus.push(created.sku);
      }

      if (createdCount > 0) {
        const audit = recordInTx(d, {
          storeId: input.toStoreId,
          actorId: actor.id,
          actorEmail: actor.email,
          action: 'product.clone',
          entityType: 'Store',
          entityId: input.toStoreId,
          metadata: {
            fromStore: fromStore.name,
            createdCount,
            skippedCount,
            skus: createdSkus.slice(0, 10).join(', '),
          },
        });
        outbox.push(audit.outbox);
      }

      return {
        result: { createdCount, skippedCount, createdSkus },
        outbox,
      };
    });
  },

  listForStore(storeId: string, limit = 50): TransferWithDetails[] {
    const db = getDB();
    const capped = Math.min(Math.max(limit, 1), 200);
    const rows = db
      .prepare<[string, string, number], StockTransfer & { fromStoreName: string; toStoreName: string; actorName: string }>(
        `SELECT t.*,
                fs.name AS fromStoreName,
                ts.name AS toStoreName,
                COALESCE(u.name, 'Staff') AS actorName
         FROM stock_transfers t
         JOIN stores fs ON fs.id = t.fromStoreId
         JOIN stores ts ON ts.id = t.toStoreId
         LEFT JOIN users u ON u.id = t.actorId
         WHERE t.fromStoreId = ? OR t.toStoreId = ?
         ORDER BY t.createdAt DESC
         LIMIT ?`,
      )
      .all(storeId, storeId, capped);

    if (rows.length === 0) return [];
    const transferIds = rows.map((r) => r.id);
    const placeholders = transferIds.map(() => '?').join(',');
    const items = db
      .prepare<string[], StockTransferItem>(
        `SELECT * FROM stock_transfer_items WHERE transferId IN (${placeholders})`,
      )
      .all(...transferIds);
    const byTransfer = new Map<string, StockTransferItem[]>();
    for (const item of items) {
      const list = byTransfer.get(item.transferId) ?? [];
      list.push(item);
      byTransfer.set(item.transferId, list);
    }
    return rows.map((r) => ({ ...r, items: byTransfer.get(r.id) ?? [] }));
  },

  /**
   * Look up live stock quantities across a restricted list of stores the caller
   * is authorized to view. Never exposes cost fields.
   */
  networkStockForStore(
    activeStoreId: string,
    authorizedStoreIds: string[],
  ): Map<string, NetworkStockLevel[]> {
    const otherStoreIds = authorizedStoreIds.filter((id) => id !== activeStoreId);
    const result = new Map<string, NetworkStockLevel[]>();
    if (otherStoreIds.length === 0) return result;

    const db = getDB();
    const placeholders = otherStoreIds.map(() => '?').join(',');
    const rows = db
      .prepare<string[], NetworkStockLevel>(
        `SELECT p.sku AS sku,
                p.storeId AS storeId,
                s.name AS storeName,
                p.id AS productId,
                p.stockQty AS stockQty,
                p.trackStock AS trackStock,
                p.active AS active
         FROM products p
         JOIN stores s ON s.id = p.storeId AND s.deletedAt IS NULL
         WHERE p.storeId IN (${placeholders})
           AND p.deletedAt IS NULL
           AND p.active = 1
         ORDER BY s.name COLLATE NOCASE ASC`,
      )
      .all(...otherStoreIds);

    for (const row of rows) {
      const key = row.sku.toLowerCase();
      const list = result.get(key) ?? [];
      list.push(row);
      result.set(key, list);
    }
    return result;
  },
};
