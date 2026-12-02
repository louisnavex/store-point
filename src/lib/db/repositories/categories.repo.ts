// Product categories repo (store-scoped).
import { getDB } from '../sqlite';
import { nowISO, type ProductCategory } from '../../types';
import { newId } from '../../ids';
import { writeTx } from './_tx';

export interface CategoryWithCount extends ProductCategory {
  productCount: number;
}

export interface CreateCategoryInput {
  name: string;
  description?: string;
  parentId?: string | null;
}

export const categoriesRepo = {
  /** Categories in display order, with the number of live products in each. */
  list(storeId: string): CategoryWithCount[] {
    return getDB()
      .prepare<[string], CategoryWithCount>(
        `SELECT c.*,
                COALESCE(COUNT(p.id), 0) AS productCount
         FROM product_categories c
         LEFT JOIN products p
           ON p.storeId = c.storeId
          AND p.categoryId = c.id
          AND p.deletedAt IS NULL
         WHERE c.storeId = ? AND c.deletedAt IS NULL
         GROUP BY c.id
         ORDER BY c.position ASC, c.name COLLATE NOCASE ASC`,
      )
      .all(storeId)
      .map((row) => ({ ...row, productCount: Number(row.productCount) }));
  },

  byId(storeId: string, id: string): ProductCategory | undefined {
    return getDB()
      .prepare<[string, string], ProductCategory>(
        'SELECT * FROM product_categories WHERE storeId=? AND id=? AND deletedAt IS NULL',
      )
      .get(storeId, id);
  },

  create(storeId: string, input: CreateCategoryInput): ProductCategory {
    return writeTx((d) => {
      const name = input.name.trim();
      if (!name) throw new Error('Category name is required.');
      if (name.length > 60) throw new Error('Category name must be 60 characters or fewer.');

      const parentId = input.parentId ? input.parentId.trim() : null;
      if (parentId) {
        const parent = d
          .prepare<[string, string], { id: string }>(
            'SELECT id FROM product_categories WHERE storeId=? AND id=? AND deletedAt IS NULL',
          )
          .get(storeId, parentId);
        if (!parent) throw new Error('Parent category not found.');
      }

      const existing = d
        .prepare<[string, string, string | null], { id: string }>(
          `SELECT id FROM product_categories
           WHERE storeId=? AND name=? COLLATE NOCASE AND COALESCE(parentId, '') = COALESCE(?, '') AND deletedAt IS NULL`,
        )
        .get(storeId, name, parentId);
      if (existing) throw new Error('A category with that name already exists under this parent.');

      const positionRow = d
        .prepare<[string], { next: number }>(
          'SELECT COALESCE(MAX(position), -1) + 1 AS next FROM product_categories WHERE storeId=?',
        )
        .get(storeId);
      const now = nowISO();
      const category: ProductCategory = {
        id: newId(),
        storeId,
        name,
        description: (input.description ?? '').trim(),
        parentId,
        position: Number(positionRow?.next ?? 0),
        createdAt: now,
        updatedAt: now,
        deletedAt: null,
      };

      d.prepare(
        `INSERT INTO product_categories(id,storeId,name,description,parentId,position,createdAt,updatedAt)
         VALUES(?,?,?,?,?,?,?,?)`,
      ).run(
        category.id,
        category.storeId,
        category.name,
        category.description,
        category.parentId,
        category.position,
        category.createdAt,
        category.updatedAt,
      );

      return {
        result: category,
        outbox: [
          {
            op: 'upsert',
            collection: 'ProductCategory',
            docId: category.id,
            payload: category,
          },
        ],
      };
    });
  },

  update(storeId: string, id: string, input: CreateCategoryInput): ProductCategory | undefined {
    return writeTx((d) => {
      const current = d
        .prepare<[string, string], ProductCategory>(
          'SELECT * FROM product_categories WHERE storeId=? AND id=? AND deletedAt IS NULL',
        )
        .get(storeId, id);
      if (!current) return { result: undefined, outbox: [] };

      const name = input.name.trim();
      if (!name) throw new Error('Category name is required.');
      if (name.length > 60) throw new Error('Category name must be 60 characters or fewer.');

      const parentId = input.parentId ? input.parentId.trim() : null;
      if (parentId === id) throw new Error('A category cannot be its own parent.');

      if (parentId) {
        const parent = d
          .prepare<[string, string], ProductCategory>(
            'SELECT * FROM product_categories WHERE storeId=? AND id=? AND deletedAt IS NULL',
          )
          .get(storeId, parentId);
        if (!parent) throw new Error('Parent category not found.');
        if (parent.parentId) {
          throw new Error('Choose a top-level category as the parent.');
        }
        const hasChildren = d
          .prepare<[string, string], { cnt: number }>(
            'SELECT COUNT(*) AS cnt FROM product_categories WHERE storeId=? AND parentId=? AND deletedAt IS NULL',
          )
          .get(storeId, id);
        if ((hasChildren?.cnt ?? 0) > 0) {
          throw new Error('Categories that have subcategories must stay top-level.');
        }
      }

      const duplicate = d
        .prepare<[string, string, string | null, string], { id: string }>(
          `SELECT id FROM product_categories
           WHERE storeId=? AND name=? COLLATE NOCASE AND COALESCE(parentId, '') = COALESCE(?, '') AND id != ? AND deletedAt IS NULL`,
        )
        .get(storeId, name, parentId, id);
      if (duplicate) throw new Error('A category with that name already exists under this parent.');

      const now = nowISO();
      const updated: ProductCategory = {
        ...current,
        name,
        description: (input.description ?? '').trim(),
        parentId,
        updatedAt: now,
      };
      d.prepare(
        `UPDATE product_categories SET name=?, description=?, parentId=?, updatedAt=? WHERE storeId=? AND id=?`,
      ).run(updated.name, updated.description, updated.parentId, now, storeId, id);

      return {
        result: updated,
        outbox: [
          {
            op: 'upsert',
            collection: 'ProductCategory',
            docId: updated.id,
            payload: updated,
          },
        ],
      };
    });
  },

  softDelete(storeId: string, id: string): boolean {
    return writeTx((d) => {
      const current = d
        .prepare<[string, string], ProductCategory>(
          'SELECT * FROM product_categories WHERE storeId=? AND id=? AND deletedAt IS NULL',
        )
        .get(storeId, id);
      if (!current) return { result: false, outbox: [] };

      const now = nowISO();
      const outbox: import('./_tx').OutboxEntry[] = [];

      // Promote subcategories to top-level so no orphaned subtrees remain.
      const children = d
        .prepare<[string, string], ProductCategory>(
          'SELECT * FROM product_categories WHERE storeId=? AND parentId=? AND deletedAt IS NULL',
        )
        .all(storeId, id);
      if (children.length > 0) {
        d.prepare(
          'UPDATE product_categories SET parentId=NULL, updatedAt=? WHERE storeId=? AND parentId=? AND deletedAt IS NULL',
        ).run(now, storeId, id);
        for (const child of children) {
          outbox.push({
            op: 'upsert',
            collection: 'ProductCategory',
            docId: child.id,
            payload: { ...child, parentId: null, updatedAt: now },
          });
        }
      }

      // Detach products from the removed category.
      d.prepare(
        'UPDATE products SET categoryId=NULL, updatedAt=? WHERE storeId=? AND categoryId=? AND deletedAt IS NULL',
      ).run(now, storeId, id);

      d.prepare('UPDATE product_categories SET deletedAt=?, updatedAt=? WHERE storeId=? AND id=?').run(
        now,
        now,
        storeId,
        id,
      );
      outbox.push({
        op: 'soft_delete',
        collection: 'ProductCategory',
        docId: id,
        payload: { ...current, deletedAt: now, updatedAt: now },
      });

      return { result: true, outbox };
    });
  },
};
