// Customers repo (store-scoped).
import { getDB } from '../sqlite';
import { nowISO, type Customer, type PaymentMethod, type SaleStatus } from '../../types';
import { newId } from '../../ids';
import { writeTx } from './_tx';

export interface CreateCustomerInput {
  name: string;
  phone?: string;
  email?: string;
  notes?: string;
}

export interface CustomerWithStats extends Customer {
  orderCount: number;
  totalSpentCents: number;
  lastOrderAt: string | null;
}

export interface CustomerSaleSummary {
  id: string;
  customerId: string;
  receiptNumber: string;
  totalCents: number;
  paymentMethod: PaymentMethod;
  status: SaleStatus;
  createdAt: string;
}

export const customersRepo = {
  list(storeId: string): Customer[] {
    return getDB()
      .prepare<[string], Customer>(
        `SELECT * FROM customers WHERE storeId = ? AND deletedAt IS NULL
         ORDER BY name COLLATE NOCASE ASC`,
      )
      .all(storeId);
  },

  /** Customers enriched with lifetime order count, spend, and latest purchase date. */
  listWithStats(storeId: string): CustomerWithStats[] {
    return getDB()
      .prepare<[string], CustomerWithStats>(
        `SELECT c.*,
                COUNT(s.id) AS orderCount,
                COALESCE(SUM(s.totalCents), 0) AS totalSpentCents,
                MAX(s.createdAt) AS lastOrderAt
         FROM customers c
         LEFT JOIN sales s
           ON s.customerId = c.id
          AND s.storeId = c.storeId
          AND s.deletedAt IS NULL
          AND s.status IN ('completed', 'partial_refund')
         WHERE c.storeId = ? AND c.deletedAt IS NULL
         GROUP BY c.id
         ORDER BY totalSpentCents DESC, c.name COLLATE NOCASE ASC`,
      )
      .all(storeId);
  },

  /** Recent sales mapped by customerId for quick CRM history inspection. */
  recentSalesByCustomer(storeId: string, limit = 400): Record<string, CustomerSaleSummary[]> {
    const rows = getDB()
      .prepare<[string, number], CustomerSaleSummary>(
        `SELECT id, customerId, receiptNumber, totalCents, paymentMethod, status, createdAt
         FROM sales
         WHERE storeId = ? AND customerId IS NOT NULL AND deletedAt IS NULL
         ORDER BY createdAt DESC
         LIMIT ?`,
      )
      .all(storeId, limit);
    const map: Record<string, CustomerSaleSummary[]> = {};
    for (const row of rows) {
      const list = (map[row.customerId] ??= []);
      if (list.length < 10) list.push(row);
    }
    return map;
  },

  byId(storeId: string, id: string): Customer | undefined {
    return getDB()
      .prepare<[string, string], Customer>(
        'SELECT * FROM customers WHERE storeId = ? AND id = ? AND deletedAt IS NULL',
      )
      .get(storeId, id);
  },

  create(storeId: string, input: CreateCustomerInput): Customer {
    return writeTx((d) => {
      const c: Customer = {
        id: newId(),
        storeId,
        name: input.name,
        phone: input.phone ?? '',
        email: input.email ?? '',
        notes: input.notes ?? '',
        createdAt: nowISO(),
        updatedAt: nowISO(),
        deletedAt: null,
      };
      d.prepare(
        `INSERT INTO customers(id,storeId,name,phone,email,notes,createdAt,updatedAt)
         VALUES(?,?,?,?,?,?,?,?)`,
      ).run(c.id, c.storeId, c.name, c.phone, c.email, c.notes, c.createdAt, c.updatedAt);
      return {
        result: c,
        outbox: [{ op: 'upsert', collection: 'Customer', docId: c.id, payload: c }],
      };
    });
  },

  update(storeId: string, id: string, patch: Partial<Omit<Customer, 'id' | 'storeId'>>): Customer | undefined {
    return writeTx((d) => {
      const cur = d
        .prepare<[string, string], Customer>(
          'SELECT * FROM customers WHERE storeId=? AND id=? AND deletedAt IS NULL',
        )
        .get(storeId, id);
      if (!cur) return { result: undefined, outbox: [] };
      const next: Customer = { ...cur, ...patch, updatedAt: nowISO() };
      d.prepare(
        'UPDATE customers SET name=?, phone=?, email=?, notes=?, updatedAt=? WHERE storeId=? AND id=?',
      ).run(next.name, next.phone, next.email, next.notes, next.updatedAt, storeId, id);
      return {
        result: next,
        outbox: [{ op: 'upsert', collection: 'Customer', docId: id, payload: next }],
      };
    });
  },

  softDelete(storeId: string, id: string): boolean {
    return writeTx((d) => {
      const cur = d
        .prepare<[string, string], Customer>(
          'SELECT * FROM customers WHERE storeId=? AND id=? AND deletedAt IS NULL',
        )
        .get(storeId, id);
      if (!cur) return { result: false, outbox: [] };
      const deletedAt = nowISO();
      const next: Customer = { ...cur, deletedAt, updatedAt: deletedAt };
      d.prepare('UPDATE customers SET deletedAt=?, updatedAt=? WHERE storeId=? AND id=?')
        .run(deletedAt, deletedAt, storeId, id);
      return {
        result: true,
        outbox: [{ op: 'soft_delete', collection: 'Customer', docId: id, payload: next }],
      };
    });
  },
};
