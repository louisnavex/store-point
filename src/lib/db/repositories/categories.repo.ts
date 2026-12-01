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
};
