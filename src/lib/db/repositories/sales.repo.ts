// Sales repo (store-scoped). Atomic checkout + atomic refund (restock).
import { format } from 'date-fns';
import { getDB } from '../sqlite';
import {
  nowISO,
  type Sale,
  type SaleItem,
  type SalePayment,
  type PaymentMethod,
  type PosShift,
  type Product,
  type ProductVariant,
  type Refund,
  type RefundItem,
  type SalePaymentMethod,
} from '../../types';
import { newId } from '../../ids';
import { writeTx, type OutboxEntry } from './_tx';
import { recordInTx } from './audit.repo';
import { postSaleInTx, postRefundInTx, postSalePurgeInTx } from './finance.repo';

/** Bucket granularity for the sales tracking panel. */
export type TrackingPeriod = 'day' | 'week' | 'month';

/** Money movement for a single period (today / this week / this month). */
export interface PeriodTotals {
  count: number;
  grossCents: number;
  netCents: number;
  itemsCount: number;
  refundsCount: number;
  refundsCents: number;
}

/** One point on the trend chart. */
export interface TrackingBucket {
  key: string;
  label: string;
  grossCents: number;
  netCents: number;
  count: number;
}

export interface TrackingTopProduct {
  productId: string;
  name: string;
  sku: string;
  qty: number;
  revenueCents: number;
}

export interface SalesTracking {
  period: TrackingPeriod;
  /** Totals for the current period (e.g. today). */
  current: PeriodTotals;
  /** Totals for the immediately preceding period, for comparison. */
  previous: PeriodTotals;
  series: TrackingBucket[];
  topProducts: TrackingTopProduct[];
}

function startOfDay(d: Date): Date {
  const x = new Date(d);
  x.setHours(0, 0, 0, 0);
  return x;
}

/** Monday-based start of the week. */
function startOfWeek(d: Date): Date {
  const x = startOfDay(d);
  const offset = (x.getDay() + 6) % 7;
  x.setDate(x.getDate() - offset);
  return x;
}

function periodRange(period: TrackingPeriod, ref: Date): { start: Date; end: Date } {
  if (period === 'day') {
    const start = startOfDay(ref);
    const end = new Date(start);
    end.setDate(end.getDate() + 1);
    return { start, end };
  }
  if (period === 'week') {
    const start = startOfWeek(ref);
    const end = new Date(start);
    end.setDate(end.getDate() + 7);
    return { start, end };
  }
  const start = new Date(startOfDay(ref).setDate(1));
  const end = new Date(start);
  end.setMonth(end.getMonth() + 1);
  return { start, end };
}

function shiftPeriod(period: TrackingPeriod, start: Date, delta: number): Date {
  const x = new Date(start);
  if (period === 'day') x.setDate(x.getDate() + delta);
  else if (period === 'week') x.setDate(x.getDate() + delta * 7);
  else x.setMonth(x.getMonth() + delta);
  return x;
}

function bucketLabel(period: TrackingPeriod, start: Date): string {
  if (period === 'month') return format(start, 'MMM yyyy');
  if (period === 'week') return `Wk ${format(start, 'MMM d')}`;
  return format(start, 'MMM d');
}

/** Aggregate gross/net/items/refunds for a half-open [startISO, endISO) range. */
function rangeTotals(storeId: string, startISO: string, endISO: string): PeriodTotals {
  const db = getDB();
  const sales = db
    .prepare<[string, string, string], Sale>(
      `SELECT * FROM sales
       WHERE storeId = ? AND deletedAt IS NULL
         AND createdAt >= ? AND createdAt < ?
         AND status IN ('completed','partial_refund')`,
    )
    .all(storeId, startISO, endISO);
  const itemsRow = db
    .prepare<[string, string, string], { total: number | null }>(
      `SELECT SUM(si.qty) as total FROM sale_items si
       JOIN sales s ON s.id = si.saleId
       WHERE s.storeId = ? AND s.deletedAt IS NULL
         AND s.createdAt >= ? AND s.createdAt < ?
         AND s.status IN ('completed','partial_refund')`,
    )
    .get(storeId, startISO, endISO);
  const refunds = db
    .prepare<[string, string, string], Refund>(
      `SELECT r.* FROM refunds r
       JOIN sales s ON s.id = r.saleId
       WHERE r.storeId = ? AND s.deletedAt IS NULL
         AND r.createdAt >= ? AND r.createdAt < ?`,
    )
    .all(storeId, startISO, endISO);
  const gross = sales.reduce((a, s) => a + s.totalCents, 0);
  const refundsCents = refunds.reduce((a, r) => a + r.totalRefundCents, 0);
  return {
    count: sales.length,
    grossCents: gross,
    netCents: gross - refundsCents,
    itemsCount: itemsRow?.total ?? 0,
    refundsCount: refunds.length,
    refundsCents,
  };
}

export interface CartLine {
  productId: string;
  variantId?: string | null;
  qty: number;
  /** Channel price override (e.g. storefront listing). When omitted, uses product sellCents + variant priceDeltaCents. */
  unitPriceCents?: number;
}

export interface SplitPaymentInput {
  method: PaymentMethod;
  amountCents: number;
}

export interface CheckoutInput {
  storeId: string;
  cashierId: string;
  customerId: string | null;
  lines: CartLine[];
  paymentMethod?: PaymentMethod;
  payments?: SplitPaymentInput[];
  discountCents?: number;
  note?: string;
  /** Optional idempotency key. Repeated requests with the same key
   *  short-circuit and return the previously persisted sale. */
  idempotencyKey?: string;
}

export interface CheckoutResult {
  sale: Sale;
  items: SaleItem[];
  payments: SalePayment[];
  receiptNumber: string;
}

export interface RefundLine {
  saleItemId: string;
  qty: number;
}

export interface RefundInput {
  storeId: string;
  saleId: string;
  cashierId: string;
  reason?: string;
  lines: RefundLine[];
  /** When omitted, refund ALL lines fully. */
  /** Idempotency key — repeated refund attempts with the same key
   *  return the previously persisted refund instead of double-refunding. */
  idempotencyKey?: string;
}

export interface SalesExportRow {
  receiptNumber: string;
  createdAt: string;
  status: string;
  paymentMethod: string;
  customerName: string | null;
  cashierName: string | null;
  itemsCount: number;
  subtotalCents: number;
  discountCents: number;
  totalCents: number;
  refundsCents: number;
}

export const salesRepo = {
  /** All sales for a store (newest first). */
  list(storeId: string, limit = 100): Sale[] {
    return getDB()
      .prepare<[string, number], Sale>(
        `SELECT * FROM sales WHERE storeId = ? AND deletedAt IS NULL
         ORDER BY createdAt DESC LIMIT ?`,
      )
      .all(storeId, limit);
  },

  /**
   * Denormalised rows for the CSV export: one row per sale with the customer
   * and cashier names resolved, the line-item count, and refunds rolled up.
   * Live (non-purged) sales only; the caller supplies the date window.
   */
  exportRows(
    storeId: string,
    fromISO: string,
    toISO: string,
    limit = 10000,
  ): SalesExportRow[] {
    return getDB()
      .prepare<[string, string, string, number], SalesExportRow>(
        `SELECT s.receiptNumber           AS receiptNumber,
                s.createdAt               AS createdAt,
                s.status                  AS status,
                s.paymentMethod           AS paymentMethod,
                c.name                    AS customerName,
                u.name                    AS cashierName,
                (SELECT COALESCE(SUM(si.qty), 0) FROM sale_items si WHERE si.saleId = s.id) AS itemsCount,
                s.subtotalCents           AS subtotalCents,
                s.discountCents           AS discountCents,
                s.totalCents              AS totalCents,
                (SELECT COALESCE(SUM(r.totalRefundCents), 0) FROM refunds r WHERE r.saleId = s.id) AS refundsCents
         FROM sales s
         LEFT JOIN customers c ON c.id = s.customerId
         LEFT JOIN users u ON u.id = s.cashierId
         WHERE s.storeId = ? AND s.deletedAt IS NULL
           AND s.createdAt >= ? AND s.createdAt < ?
         ORDER BY s.createdAt DESC
         LIMIT ?`,
      )
      .all(storeId, fromISO, toISO, limit);
  },

  byId(storeId: string, id: string): Sale | undefined {
    return getDB()
      .prepare<[string, string], Sale>(
        'SELECT * FROM sales WHERE storeId = ? AND id = ? AND deletedAt IS NULL',
      )
      .get(storeId, id);
  },

  /** Purged records only — never mixed into list(). Higher-up oversight. */
  purgedList(storeId: string, limit = 50): Sale[] {
    return getDB()
      .prepare<[string, number], Sale>(
        `SELECT * FROM sales WHERE storeId = ? AND deletedAt IS NOT NULL
         ORDER BY purgedAt DESC LIMIT ?`,
      )
      .all(storeId, limit);
  },

  purgedById(storeId: string, id: string): Sale | undefined {
    return getDB()
      .prepare<[string, string], Sale>(
        'SELECT * FROM sales WHERE storeId = ? AND id = ? AND deletedAt IS NOT NULL',
      )
      .get(storeId, id);
  },

  items(saleId: string): SaleItem[] {
    return getDB()
      .prepare<[string], SaleItem>(
        'SELECT * FROM sale_items WHERE saleId = ? ORDER BY rowid ASC',
      )
      .all(saleId);
  },

  payments(saleId: string): SalePayment[] {
    return getDB()
      .prepare<[string], SalePayment>(
        'SELECT * FROM sale_payments WHERE saleId = ? ORDER BY rowid ASC',
      )
      .all(saleId);
  },

  refundsForSale(saleId: string): (Refund & { items: RefundItem[] })[] {
    const refunds = getDB()
      .prepare<[string], Refund>(
        'SELECT * FROM refunds WHERE saleId = ? ORDER BY createdAt ASC',
      )
      .all(saleId);
    return refunds.map((r) => ({
      ...r,
      items: getDB()
        .prepare<[string], RefundItem>('SELECT * FROM refund_items WHERE refundId = ?')
        .all(r.id),
    }));
  },

  /**
   * Atomic checkout: validates stock, decrements products, creates sale + items,
   * and emits outbox entries — all in one SQLite transaction.
   */
  checkout(input: CheckoutInput): CheckoutResult {
    if (input.lines.length === 0) throw new Error('Cart is empty');

    // Idempotency: if a prior run stored a result for this key, short-circuit
    // before mutating anything.
    if (input.idempotencyKey) {
      const existing = getDB()
        .prepare<[string, string], Sale>(
          `SELECT * FROM sales WHERE storeId = ? AND idempotencyKey = ? AND deletedAt IS NULL`,
        )
        .get(input.storeId, input.idempotencyKey);
      if (existing) {
        const items = getDB()
          .prepare<[string], SaleItem>(
            'SELECT * FROM sale_items WHERE saleId = ? ORDER BY rowid ASC',
          )
          .all(existing.id);
        const payments = getDB()
          .prepare<[string], SalePayment>(
            'SELECT * FROM sale_payments WHERE saleId = ? ORDER BY rowid ASC',
          )
          .all(existing.id);
        return { sale: existing, items, payments, receiptNumber: existing.receiptNumber };
      }
    }

    const saleId = newId();
    const now = nowISO();
    const receiptNumber = `R-${now.replace(/[:T.Z-]/g, '').slice(0, 12)}-${saleId.slice(-4).toUpperCase()}`;

    return writeTx((d) => {
      const items: SaleItem[] = [];
      let subtotal = 0;
      const productStockMap = new Map<string, { product: Product; nextQty: number }>();
      const variantStockMap = new Map<string, { variant: ProductVariant; nextQty: number }>();

      for (const line of input.lines) {
        if (!Number.isInteger(line.qty) || line.qty <= 0) {
          throw new Error('Line quantities must be positive whole numbers');
        }
        const existingProdEntry = productStockMap.get(line.productId);
        const p =
          existingProdEntry?.product ??
          d
            .prepare<[string, string], Product>(
              `SELECT * FROM products WHERE storeId = ? AND id = ? AND deletedAt IS NULL`,
            )
            .get(input.storeId, line.productId);
        if (!p) throw new Error(`Product ${line.productId} not found`);
        if (!p.active) throw new Error(`Product ${p.name} is inactive`);

        let variant: ProductVariant | undefined;
        if (line.variantId) {
          const existingVarEntry = variantStockMap.get(line.variantId);
          variant =
            existingVarEntry?.variant ??
            d
              .prepare<[string, string, string], ProductVariant>(
                `SELECT * FROM product_variants
                 WHERE id = ? AND storeId = ? AND productId = ? AND deletedAt IS NULL`,
              )
              .get(line.variantId, input.storeId, p.id);
          if (!variant) throw new Error(`Selected option for ${p.name} was not found`);
          if (!variant.active) throw new Error(`Option ${variant.name} for ${p.name} is inactive`);
        }

        const tracksStock = p.trackStock === 1;
        if (tracksStock) {
          const currentProdQty = existingProdEntry ? existingProdEntry.nextQty : p.stockQty;
          const nextProdQty = currentProdQty - line.qty;
          if (nextProdQty < 0) throw new Error(`Insufficient stock for ${p.name}`);
          productStockMap.set(p.id, { product: p, nextQty: nextProdQty });

          if (variant) {
            const existingVar = variantStockMap.get(variant.id);
            const currentVarQty = existingVar ? existingVar.nextQty : variant.stockQty;
            const nextVarQty = currentVarQty - line.qty;
            if (nextVarQty < 0) {
              throw new Error(`Insufficient stock for ${p.name} (${variant.name})`);
            }
            variantStockMap.set(variant.id, { variant, nextQty: nextVarQty });
          }
        }

        const unitPrice =
          line.unitPriceCents !== undefined
            ? line.unitPriceCents
            : p.sellCents + (variant?.priceDeltaCents ?? 0);
        if (!Number.isInteger(unitPrice) || unitPrice < 0) {
          throw new Error(`Invalid price for ${p.name}`);
        }
        subtotal += unitPrice * line.qty;
        items.push({
          id: newId(),
          saleId,
          productId: p.id,
          variantId: variant?.id ?? null,
          variantLabel: variant?.name ?? null,
          productName: p.name,
          productSku: variant?.sku || p.sku,
          qty: line.qty,
          sellCentsSnapshot: unitPrice,
          lineTotalCents: unitPrice * line.qty,
        });
      }

      const discount = input.discountCents ?? 0;
      if (discount < 0 || discount > subtotal) throw new Error('Invalid discount');
      const total = subtotal - discount;

      let effectiveMethod: SalePaymentMethod = input.paymentMethod ?? 'cash';
      const salePayments: SalePayment[] = [];
      if (input.payments && input.payments.length > 0) {
        let sum = 0;
        for (const pmt of input.payments) {
          if (!Number.isInteger(pmt.amountCents) || pmt.amountCents <= 0) {
            throw new Error('Split payment legs must be positive amounts.');
          }
          sum += pmt.amountCents;
        }
        if (sum !== total) {
          throw new Error('Split payments must add up exactly to the sale total.');
        }
        effectiveMethod = input.payments.length === 1 ? input.payments[0]!.method : 'split';
        for (const pmt of input.payments) {
          salePayments.push({
            id: newId(),
            storeId: input.storeId,
            saleId,
            method: pmt.method,
            amountCents: pmt.amountCents,
            createdAt: now,
          });
        }
      } else if (total > 0) {
        salePayments.push({
          id: newId(),
          storeId: input.storeId,
          saleId,
          method: input.paymentMethod ?? 'cash',
          amountCents: total,
          createdAt: now,
        });
      }

      const sale: Sale = {
        id: saleId,
        storeId: input.storeId,
        customerId: input.customerId,
        cashierId: input.cashierId,
        subtotalCents: subtotal,
        discountCents: discount,
        totalCents: total,
        paymentMethod: effectiveMethod,
        receiptNumber,
        status: 'completed',
        note: input.note ?? '',
        idempotencyKey: input.idempotencyKey ?? null,
        createdAt: now,
        updatedAt: now,
        deletedAt: null,
        purgedAt: null,
        purgedBy: null,
        purgeReason: null,
      };
      d.prepare(
        `INSERT INTO sales(id,storeId,customerId,cashierId,subtotalCents,discountCents,totalCents,paymentMethod,receiptNumber,status,note,idempotencyKey,createdAt,updatedAt)
         VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      ).run(
        sale.id,
        sale.storeId,
        sale.customerId,
        sale.cashierId,
        sale.subtotalCents,
        sale.discountCents,
        sale.totalCents,
        sale.paymentMethod,
        sale.receiptNumber,
        sale.status,
        sale.note,
        sale.idempotencyKey,
        sale.createdAt,
        sale.updatedAt,
      );

      const outbox: OutboxEntry[] = [];
      outbox.push({ op: 'upsert', collection: 'Sale', docId: saleId, payload: sale });

      for (const sp of salePayments) {
        d.prepare(
          `INSERT INTO sale_payments(id,storeId,saleId,method,amountCents,createdAt)
           VALUES(?,?,?,?,?,?)`,
        ).run(sp.id, sp.storeId, sp.saleId, sp.method, sp.amountCents, sp.createdAt);
        outbox.push({ op: 'upsert', collection: 'SalePayment', docId: sp.id, payload: sp });
      }

      for (const { product: p, nextQty } of productStockMap.values()) {
        d.prepare('UPDATE products SET stockQty=?, updatedAt=? WHERE id=?').run(nextQty, now, p.id);
        outbox.push({
          op: 'upsert',
          collection: 'Product',
          docId: p.id,
          payload: { ...p, stockQty: nextQty, updatedAt: now },
        });
      }

      for (const { variant: v, nextQty } of variantStockMap.values()) {
        d.prepare('UPDATE product_variants SET stockQty=?, updatedAt=? WHERE id=?').run(
          nextQty,
          now,
          v.id,
        );
        outbox.push({
          op: 'upsert',
          collection: 'ProductVariant',
          docId: v.id,
          payload: { ...v, stockQty: nextQty, updatedAt: now },
        });
      }

      for (const it of items) {
        d.prepare(
          `INSERT INTO sale_items(id,saleId,productId,variantId,variantLabel,productName,productSku,qty,sellCentsSnapshot,lineTotalCents)
           VALUES(?,?,?,?,?,?,?,?,?,?)`,
        ).run(
          it.id,
          it.saleId,
          it.productId,
          it.variantId ?? null,
          it.variantLabel ?? null,
          it.productName,
          it.productSku,
          it.qty,
          it.sellCentsSnapshot,
          it.lineTotalCents,
        );
        outbox.push({ op: 'upsert', collection: 'SaleItem', docId: it.id, payload: it });
      }

      outbox.push(...postSaleInTx(d, sale));

      return { result: { sale, items, payments: salePayments, receiptNumber }, outbox };
    });
  },

  /**
   * Atomic refund: restores stock, marks sale as '(partial_)refunded',
   * creates a Refund + RefundItems rows, emits outbox.
   *
   * Idempotency: if `idempotencyKey` is provided and a refund with the same
   * (storeId, idempotencyKey) exists, return that refund instead of
   * double-refunding.
   */
  refund(input: RefundInput): Refund {
    if (input.idempotencyKey) {
      const existing = getDB()
        .prepare<[string, string], Refund>(
          'SELECT * FROM refunds WHERE storeId = ? AND idempotencyKey = ?',
        )
        .get(input.storeId, input.idempotencyKey);
      if (existing) return existing;
    }
    return writeTx((d) => {
      const sale = d
        .prepare<[string, string], Sale>(
          'SELECT * FROM sales WHERE storeId=? AND id=? AND deletedAt IS NULL',
        )
        .get(input.storeId, input.saleId);
      if (!sale) throw new Error('Sale not found');

      const saleItems = d
        .prepare<[string], SaleItem>('SELECT * FROM sale_items WHERE saleId = ?')
        .all(input.saleId);

      const refundId = newId();
      const now = nowISO();
      let totalRefund = 0;
      const refundItems: RefundItem[] = [];
      const outbox: import('./_tx').OutboxEntry[] = [];

      // Pass 1: validate each line and compute the refund total. Nothing is
      // written yet — refund_items.refundId has a FK on refunds(id), so the
      // parent `refunds` row must exist BEFORE its children are inserted
      // (same reason checkout inserts `sales` before `sale_items`).
      for (const line of input.lines) {
        const si = saleItems.find((i) => i.id === line.saleItemId);
        if (!si) throw new Error(`Sale item ${line.saleItemId} not on this sale`);
        if (line.qty <= 0 || line.qty > si.qty) throw new Error('Invalid refund qty');
        const refundCents = line.qty * si.sellCentsSnapshot;
        totalRefund += refundCents;
        refundItems.push({
          id: newId(),
          refundId,
          saleItemId: si.id,
          qty: line.qty,
          refundCents,
        });
      }

      // Pass 2: insert the parent refund row first (satisfies the FK for the
      // refund_items rows below).
      const refund: Refund = {
        id: refundId,
        storeId: input.storeId,
        saleId: input.saleId,
        cashierId: input.cashierId,
        totalRefundCents: totalRefund,
        reason: input.reason ?? '',
        idempotencyKey: input.idempotencyKey ?? null,
        createdAt: now,
      };
      d.prepare(
        `INSERT INTO refunds(id,storeId,saleId,cashierId,totalRefundCents,reason,idempotencyKey,createdAt)
         VALUES(?,?,?,?,?,?,?,?)`,
      ).run(
        refund.id,
        refund.storeId,
        refund.saleId,
        refund.cashierId,
        refund.totalRefundCents,
        refund.reason,
        refund.idempotencyKey,
        refund.createdAt,
      );
      outbox.push({ op: 'upsert', collection: 'Refund', docId: refundId, payload: refund });

      // Pass 3: restock products (+ variants) and insert the child refund_items rows.
      for (let i = 0; i < input.lines.length; i++) {
        const line = input.lines[i]!;
        const ri = refundItems[i]!;
        const si = saleItems.find((x) => x.id === line.saleItemId)!;
        const p = d
          .prepare<[string], Product>('SELECT * FROM products WHERE id = ?')
          .get(si.productId);
        if (p && p.trackStock === 1) {
          const nextQty = p.stockQty + line.qty;
          d.prepare('UPDATE products SET stockQty=?, updatedAt=? WHERE id=?').run(
            nextQty,
            now,
            p.id,
          );
          outbox.push({
            op: 'upsert',
            collection: 'Product',
            docId: p.id,
            payload: { ...p, stockQty: nextQty, updatedAt: now },
          });
          if (si.variantId) {
            const v = d
              .prepare<[string], ProductVariant>(
                'SELECT * FROM product_variants WHERE id = ? AND deletedAt IS NULL',
              )
              .get(si.variantId);
            if (v) {
              const nextVQty = v.stockQty + line.qty;
              d.prepare('UPDATE product_variants SET stockQty=?, updatedAt=? WHERE id=?').run(
                nextVQty,
                now,
                v.id,
              );
              outbox.push({
                op: 'upsert',
                collection: 'ProductVariant',
                docId: v.id,
                payload: { ...v, stockQty: nextVQty, updatedAt: now },
              });
            }
          }
        }
        d.prepare(
          `INSERT INTO refund_items(id,refundId,saleItemId,qty,refundCents)
           VALUES(?,?,?,?,?)`,
        ).run(ri.id, ri.refundId, ri.saleItemId, ri.qty, ri.refundCents);
        outbox.push({ op: 'upsert', collection: 'RefundItem', docId: ri.id, payload: ri });
      }

      // Update sale status: mark refunded/partial_refund based on cumulative
      // refunded qty vs original sold qty per sale_item.
      const previouslyRefunded = new Map<string, number>();
      const priorRefundRows = d
        .prepare<[string, string], { id: string }>('SELECT id FROM refunds WHERE saleId = ? AND id != ?')
        .all(sale.id, refundId);
      for (const r of priorRefundRows) {
        const ritems = d
          .prepare<[string], { saleItemId: string; qty: number }>(
            'SELECT saleItemId, qty FROM refund_items WHERE refundId = ?',
          )
          .all(r.id);
        for (const ri of ritems) {
          previouslyRefunded.set(
            ri.saleItemId,
            (previouslyRefunded.get(ri.saleItemId) ?? 0) + ri.qty,
          );
        }
      }
      const thisRefundByItem = new Map<string, number>();
      for (const l of input.lines) thisRefundByItem.set(l.saleItemId, l.qty);

      let allFullyRefunded = true;
      for (const si of saleItems) {
        const total =
          (previouslyRefunded.get(si.id) ?? 0) + (thisRefundByItem.get(si.id) ?? 0);
        if (total < si.qty) {
          allFullyRefunded = false;
          break;
        }
      }
      const nextStatus: import('../../types').SaleStatus = allFullyRefunded
        ? 'refunded'
        : 'partial_refund';
      d.prepare('UPDATE sales SET status=?, updatedAt=? WHERE id=?').run(nextStatus, now, sale.id);
      outbox.push({
        op: 'upsert',
        collection: 'Sale',
        docId: sale.id,
        payload: { ...sale, status: nextStatus, updatedAt: now },
      });

      // Refund debits the same account that received the original sale.
      outbox.push(...postRefundInTx(d, refund, sale));

      return { result: refund, outbox };
    });
  },

  /**
   * Enterprise-style purge of a mistaken sale record.
   *
   * Soft-deletes the row (deletedAt + purge metadata), restocks anything
   * refunds have not already returned, syncs through the outbox, and writes
   * an immutable audit entry — all in ONE transaction, so the record can
   * never vanish without its trail or keep its trail without vanishing.
   * The row stays queryable via purgedList/purgedById for higher-ups only.
   */
  purge(input: {
    storeId: string;
    saleId: string;
    actorId: string;
    actorEmail?: string | null;
    reason: string;
  }): Sale {
    return writeTx((d) => {
      const sale = d
        .prepare<[string, string], Sale>(
          'SELECT * FROM sales WHERE storeId=? AND id=? AND deletedAt IS NULL',
        )
        .get(input.storeId, input.saleId);
      if (!sale) throw new Error('Sale not found');

      const saleItems = d
        .prepare<[string], SaleItem>('SELECT * FROM sale_items WHERE saleId = ?')
        .all(sale.id);

      // Quantities already returned via refunds must not restock a second time.
      const refundedByItem = new Map<string, number>();
      const refundRows = d
        .prepare<[string], { id: string }>('SELECT id FROM refunds WHERE saleId = ?')
        .all(sale.id);
      for (const r of refundRows) {
        const ritems = d
          .prepare<[string], { saleItemId: string; qty: number }>(
            'SELECT saleItemId, qty FROM refund_items WHERE refundId = ?',
          )
          .all(r.id);
        for (const ri of ritems) {
          refundedByItem.set(ri.saleItemId, (refundedByItem.get(ri.saleItemId) ?? 0) + ri.qty);
        }
      }

      const now = nowISO();
      const outbox: import('./_tx').OutboxEntry[] = [];
      let restockedLines = 0;

      // Wipe the slate clean: unsold stock goes back on the shelf.
      for (const si of saleItems) {
        const restockQty = si.qty - (refundedByItem.get(si.id) ?? 0);
        if (restockQty <= 0) continue;
        const p = d
          .prepare<[string], Product>('SELECT * FROM products WHERE id = ?')
          .get(si.productId);
        if (!p || p.trackStock !== 1) continue;
        const nextQty = p.stockQty + restockQty;
        d.prepare('UPDATE products SET stockQty=?, updatedAt=? WHERE id=?').run(nextQty, now, p.id);
        outbox.push({
          op: 'upsert',
          collection: 'Product',
          docId: p.id,
          payload: { ...p, stockQty: nextQty, updatedAt: now },
        });
        if (si.variantId) {
          const v = d
            .prepare<[string], ProductVariant>(
              'SELECT * FROM product_variants WHERE id = ? AND deletedAt IS NULL',
            )
            .get(si.variantId);
          if (v) {
            const nextVQty = v.stockQty + restockQty;
            d.prepare('UPDATE product_variants SET stockQty=?, updatedAt=? WHERE id=?').run(
              nextVQty,
              now,
              v.id,
            );
            outbox.push({
              op: 'upsert',
              collection: 'ProductVariant',
              docId: v.id,
              payload: { ...v, stockQty: nextVQty, updatedAt: now },
            });
          }
        }
        restockedLines += 1;
      }

      const purged: Sale = {
        ...sale,
        deletedAt: now,
        updatedAt: now,
        purgedAt: now,
        purgedBy: input.actorId,
        purgeReason: input.reason,
      };
      d.prepare(
        `UPDATE sales SET deletedAt=?, purgedAt=?, purgedBy=?, purgeReason=?, updatedAt=?
         WHERE storeId=? AND id=?`,
      ).run(now, now, input.actorId, input.reason, now, input.storeId, sale.id);
      outbox.push({ op: 'soft_delete', collection: 'Sale', docId: sale.id, payload: purged });

      // Immutable audit entry, committed atomically with the purge itself.
      const audit = recordInTx(d, {
        storeId: input.storeId,
        actorId: input.actorId,
        actorEmail: input.actorEmail ?? null,
        action: 'sale.purged',
        entityType: 'Sale',
        entityId: sale.id,
        metadata: {
          receiptNumber: sale.receiptNumber,
          totalCents: sale.totalCents,
          paymentMethod: sale.paymentMethod,
          reason: input.reason,
          restockedLines,
        },
      });
      outbox.push(audit.outbox);

      // A purge means the transaction never happened: take the remaining net
      // cash back out of the account that received it (refunds already net out).
      outbox.push(...postSalePurgeInTx(d, purged, input.actorId, input.reason));

      return { result: purged, outbox };
    });
  },

  /**
   * Aggregate for the daily cash-up report. Inclusive of dateStart.
   */
  dailySummary(storeId: string, date: Date): {
    count: number;
    totalCents: number;
    itemsCount: number;
    refundsCount: number;
    refundsCents: number;
    byPaymentMethod: Record<string, { count: number; cents: number }>;
  } {
    const start = new Date(date);
    start.setHours(0, 0, 0, 0);
    const end = new Date(start);
    end.setDate(end.getDate() + 1);

    const sales = getDB()
      .prepare<[string, string, string], Sale>(
        `SELECT * FROM sales
         WHERE storeId = ? AND deletedAt IS NULL
           AND createdAt >= ? AND createdAt < ?
           AND status IN ('completed','partial_refund')`,
      )
      .all(storeId, start.toISOString(), end.toISOString());

    const itemsRow = getDB()
      .prepare<[string, string, string], { total: number | null }>(
        `SELECT SUM(si.qty) as total FROM sale_items si
         JOIN sales s ON s.id = si.saleId
         WHERE s.storeId = ? AND s.deletedAt IS NULL
           AND s.createdAt >= ? AND s.createdAt < ?
           AND s.status IN ('completed','partial_refund')`,
      )
      .get(storeId, start.toISOString(), end.toISOString());

    // Refunds of purged sales follow their sale out of the report — purging
    // must wipe the transaction from money reporting for every role.
    const refunds = getDB()
      .prepare<[string, string, string], Refund>(
        `SELECT r.* FROM refunds r
         JOIN sales s ON s.id = r.saleId
         WHERE r.storeId = ? AND s.deletedAt IS NULL
           AND r.createdAt >= ? AND r.createdAt < ?`,
      )
      .all(storeId, start.toISOString(), end.toISOString());

    const byMethod: Record<string, { count: number; cents: number }> = {};
    const splitStmt = getDB().prepare<[string], { method: PaymentMethod; amountCents: number }>(
      'SELECT method, amountCents FROM sale_payments WHERE saleId = ? ORDER BY rowid ASC',
    );
    let total = 0;
    for (const s of sales) {
      total += s.totalCents;
      const legs = splitStmt.all(s.id);
      if (legs.length > 0) {
        const seenMethods = new Set<string>();
        for (const leg of legs) {
          const m = (byMethod[leg.method] ??= { count: 0, cents: 0 });
          if (!seenMethods.has(leg.method)) {
            m.count += 1;
            seenMethods.add(leg.method);
          }
          m.cents += leg.amountCents;
        }
      } else {
        const m = (byMethod[s.paymentMethod] ??= { count: 0, cents: 0 });
        m.count += 1;
        m.cents += s.totalCents;
      }
    }
    return {
      count: sales.length,
      totalCents: total,
      itemsCount: itemsRow?.total ?? 0,
      refundsCount: refunds.length,
      refundsCents: refunds.reduce((a, r) => a + r.totalRefundCents, 0),
      byPaymentMethod: byMethod,
    };
  },

  // -------------------------------------------------------------------------
  // POS Shift / Till Drawer Sessions
  // -------------------------------------------------------------------------

  activeShift(storeId: string): (PosShift & { cashierName: string }) | undefined {
    return getDB()
      .prepare<[string], PosShift & { cashierName: string }>(
        `SELECT s.*, COALESCE(u.name, 'Staff') AS cashierName
         FROM pos_shifts s
         LEFT JOIN users u ON u.id = s.cashierId
         WHERE s.storeId = ? AND s.status = 'open'
         ORDER BY s.openedAt DESC LIMIT 1`,
      )
      .get(storeId);
  },

  listShifts(
    storeId: string,
    limit = 30,
  ): Array<PosShift & { cashierName: string; closedByName: string | null }> {
    return getDB()
      .prepare<[string, number], PosShift & { cashierName: string; closedByName: string | null }>(
        `SELECT s.*,
                COALESCE(u1.name, 'Staff') AS cashierName,
                u2.name AS closedByName
         FROM pos_shifts s
         LEFT JOIN users u1 ON u1.id = s.cashierId
         LEFT JOIN users u2 ON u2.id = s.closedById
         WHERE s.storeId = ?
         ORDER BY s.openedAt DESC LIMIT ?`,
      )
      .all(storeId, Math.min(Math.max(limit, 1), 100));
  },

  expectedCashForShift(
    storeId: string,
    openedAt: string,
    openingFloatCents: number,
    closedAt: string = nowISO(),
  ): { cashSalesCents: number; cashRefundsCents: number; expectedCashCents: number } {
    const d = getDB();
    const salesInShift = d
      .prepare<[string, string, string], Sale>(
        `SELECT * FROM sales
         WHERE storeId = ? AND deletedAt IS NULL
           AND createdAt >= ? AND createdAt <= ?
           AND status IN ('completed','partial_refund','refunded')`,
      )
      .all(storeId, openedAt, closedAt);

    const paymentStmt = d.prepare<[string], { method: PaymentMethod; amountCents: number }>(
      'SELECT method, amountCents FROM sale_payments WHERE saleId = ?',
    );

    let cashSalesCents = 0;
    for (const s of salesInShift) {
      const legs = paymentStmt.all(s.id);
      if (legs.length > 0) {
        cashSalesCents += legs
          .filter((l) => l.method === 'cash')
          .reduce((sum, l) => sum + l.amountCents, 0);
      } else if (s.paymentMethod === 'cash') {
        cashSalesCents += s.totalCents;
      }
    }

    const refundsInShift = d
      .prepare<[string, string, string], Refund & { salePaymentMethod: SalePaymentMethod; saleTotalCents: number }>(
        `SELECT r.*, s.paymentMethod AS salePaymentMethod, s.totalCents AS saleTotalCents
         FROM refunds r
         JOIN sales s ON s.id = r.saleId
         WHERE r.storeId = ? AND s.deletedAt IS NULL
           AND r.createdAt >= ? AND r.createdAt <= ?`,
      )
      .all(storeId, openedAt, closedAt);

    let cashRefundsCents = 0;
    for (const r of refundsInShift) {
      const legs = paymentStmt.all(r.saleId);
      if (legs.length > 0 && r.saleTotalCents > 0) {
        const cashPaid = legs
          .filter((l) => l.method === 'cash')
          .reduce((sum, l) => sum + l.amountCents, 0);
        if (cashPaid > 0) {
          cashRefundsCents += Math.round((r.totalRefundCents * cashPaid) / r.saleTotalCents);
        }
      } else if (r.salePaymentMethod === 'cash') {
        cashRefundsCents += r.totalRefundCents;
      }
    }

    return {
      cashSalesCents,
      cashRefundsCents,
      expectedCashCents: openingFloatCents + cashSalesCents - cashRefundsCents,
    };
  },

  openShift(input: {
    storeId: string;
    cashierId: string;
    actorEmail?: string | null;
    openingFloatCents: number;
    note?: string;
  }): PosShift {
    if (!Number.isInteger(input.openingFloatCents) || input.openingFloatCents < 0) {
      throw new Error('Opening float must be zero or a positive amount.');
    }
    return writeTx((d) => {
      const openExisting = d
        .prepare<[string], { id: string }>(
          "SELECT id FROM pos_shifts WHERE storeId=? AND status='open' LIMIT 1",
        )
        .get(input.storeId);
      if (openExisting) {
        throw new Error('A till shift is already open for this store. Close it first.');
      }

      const now = nowISO();
      const shift: PosShift = {
        id: newId(),
        storeId: input.storeId,
        cashierId: input.cashierId,
        status: 'open',
        openingFloatCents: input.openingFloatCents,
        expectedCashCents: null,
        countedCashCents: null,
        varianceCents: null,
        note: (input.note ?? '').trim(),
        openedAt: now,
        closedAt: null,
        closedById: null,
      };
      d.prepare(
        `INSERT INTO pos_shifts(id,storeId,cashierId,status,openingFloatCents,expectedCashCents,countedCashCents,varianceCents,note,openedAt,closedAt,closedById)
         VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`,
      ).run(
        shift.id,
        shift.storeId,
        shift.cashierId,
        shift.status,
        shift.openingFloatCents,
        shift.expectedCashCents,
        shift.countedCashCents,
        shift.varianceCents,
        shift.note,
        shift.openedAt,
        shift.closedAt,
        shift.closedById,
      );

      const audit = recordInTx(d, {
        storeId: input.storeId,
        actorId: input.cashierId,
        actorEmail: input.actorEmail ?? null,
        action: 'pos.shift_open',
        entityType: 'PosShift',
        entityId: shift.id,
        metadata: { openingFloatCents: shift.openingFloatCents, note: shift.note },
      });

      return {
        result: shift,
        outbox: [
          { op: 'upsert', collection: 'PosShift', docId: shift.id, payload: shift },
          audit.outbox,
        ],
      };
    });
  },

  closeShift(input: {
    storeId: string;
    shiftId: string;
    actorId: string;
    actorEmail?: string | null;
    countedCashCents: number;
    note?: string;
  }): PosShift {
    if (!Number.isInteger(input.countedCashCents) || input.countedCashCents < 0) {
      throw new Error('Counted cash must be zero or a positive amount.');
    }
    return writeTx((d) => {
      const shift = d
        .prepare<[string, string], PosShift>(
          'SELECT * FROM pos_shifts WHERE storeId=? AND id=?',
        )
        .get(input.storeId, input.shiftId);
      if (!shift) throw new Error('Shift not found.');
      if (shift.status !== 'open') throw new Error('This shift is already closed.');

      const now = nowISO();
      const salesInShift = d
        .prepare<[string, string, string], Sale>(
          `SELECT * FROM sales
           WHERE storeId = ? AND deletedAt IS NULL
             AND createdAt >= ? AND createdAt <= ?
             AND status IN ('completed','partial_refund','refunded')`,
        )
        .all(input.storeId, shift.openedAt, now);
      const paymentStmt = d.prepare<[string], { method: PaymentMethod; amountCents: number }>(
        'SELECT method, amountCents FROM sale_payments WHERE saleId = ?',
      );
      let cashSalesCents = 0;
      for (const s of salesInShift) {
        const legs = paymentStmt.all(s.id);
        if (legs.length > 0) {
          cashSalesCents += legs
            .filter((l) => l.method === 'cash')
            .reduce((sum, l) => sum + l.amountCents, 0);
        } else if (s.paymentMethod === 'cash') {
          cashSalesCents += s.totalCents;
        }
      }
      const refundsInShift = d
        .prepare<[string, string, string], Refund & { salePaymentMethod: SalePaymentMethod; saleTotalCents: number }>(
          `SELECT r.*, s.paymentMethod AS salePaymentMethod, s.totalCents AS saleTotalCents
           FROM refunds r
           JOIN sales s ON s.id = r.saleId
           WHERE r.storeId = ? AND s.deletedAt IS NULL
             AND r.createdAt >= ? AND r.createdAt <= ?`,
        )
        .all(input.storeId, shift.openedAt, now);
      let cashRefundsCents = 0;
      for (const r of refundsInShift) {
        const legs = paymentStmt.all(r.saleId);
        if (legs.length > 0 && r.saleTotalCents > 0) {
          const cashPaid = legs
            .filter((l) => l.method === 'cash')
            .reduce((sum, l) => sum + l.amountCents, 0);
          if (cashPaid > 0) {
            cashRefundsCents += Math.round((r.totalRefundCents * cashPaid) / r.saleTotalCents);
          }
        } else if (r.salePaymentMethod === 'cash') {
          cashRefundsCents += r.totalRefundCents;
        }
      }

      const expectedCashCents = shift.openingFloatCents + cashSalesCents - cashRefundsCents;
      const varianceCents = input.countedCashCents - expectedCashCents;
      const combinedNote = [shift.note, (input.note ?? '').trim()].filter(Boolean).join(' · ');

      const closed: PosShift = {
        ...shift,
        status: 'closed',
        expectedCashCents,
        countedCashCents: input.countedCashCents,
        varianceCents,
        note: combinedNote,
        closedAt: now,
        closedById: input.actorId,
      };
      d.prepare(
        `UPDATE pos_shifts
         SET status='closed', expectedCashCents=?, countedCashCents=?, varianceCents=?, note=?, closedAt=?, closedById=?
         WHERE storeId=? AND id=?`,
      ).run(
        closed.expectedCashCents,
        closed.countedCashCents,
        closed.varianceCents,
        closed.note,
        closed.closedAt,
        closed.closedById,
        input.storeId,
        shift.id,
      );

      const audit = recordInTx(d, {
        storeId: input.storeId,
        actorId: input.actorId,
        actorEmail: input.actorEmail ?? null,
        action: 'pos.shift_close',
        entityType: 'PosShift',
        entityId: shift.id,
        metadata: {
          openingFloatCents: shift.openingFloatCents,
          expectedCashCents,
          countedCashCents: input.countedCashCents,
          varianceCents,
          note: combinedNote,
        },
      });

      return {
        result: closed,
        outbox: [
          { op: 'upsert', collection: 'PosShift', docId: closed.id, payload: closed },
          audit.outbox,
        ],
      };
    });
  },

  /** 14-day time series (oldest first) for the dashboard chart. */
  dailyTimeSeries(storeId: string, days = 14): Array<{ date: string; cents: number; count: number }> {
    const out: Array<{ date: string; cents: number; count: number }> = [];
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    for (let i = days - 1; i >= 0; i--) {
      const d = new Date(today);
      d.setDate(d.getDate() - i);
      const start = d;
      const end = new Date(d);
      end.setDate(end.getDate() + 1);
      const rows = getDB()
        .prepare<[string, string, string], Sale>(
          `SELECT * FROM sales
           WHERE storeId = ? AND deletedAt IS NULL
             AND createdAt >= ? AND createdAt < ?
             AND status IN ('completed','partial_refund')`,
        )
        .all(storeId, start.toISOString(), end.toISOString());
      out.push({
        date: d.toISOString().slice(0, 10),
        cents: rows.reduce((a, s) => a + s.totalCents, 0),
        count: rows.length,
      });
    }
    return out;
  },

  /**
   * Daily / weekly / monthly tracking: current-period totals vs the previous
   * period, a bucketed trend series, and the best-selling products. Powers the
   * tracking panel on the sales history page. Refunded sales are excluded from
   * gross (they show as refundsCents), matching the cash-up report.
   */
  tracking(
    storeId: string,
    period: TrackingPeriod,
    ref: Date = new Date(),
    buckets = 14,
  ): SalesTracking {
    const currentRange = periodRange(period, ref);
    const previousRange = periodRange(period, shiftPeriod(period, currentRange.start, -1));

    // Build the trend buckets up-front so every series point is present even
    // when a bucket has no sales.
    const seriesRanges: Array<{ start: Date; end: Date; key: string; label: string }> = [];
    for (let i = buckets - 1; i >= 0; i--) {
      const { start, end } = periodRange(period, shiftPeriod(period, ref, -i));
      seriesRanges.push({
        start,
        end,
        key: start.toISOString().slice(0, 10),
        label: bucketLabel(period, start),
      });
    }

    const windowStart = seriesRanges[0]!.start.toISOString();
    const windowEnd = currentRange.end.toISOString();

    // Pull the window once and bucket in memory (store-local buckets must match
    // the panel's timezone, which SQL strftime on a UTC string cannot do).
    const sales = getDB()
      .prepare<[string, string, string], Sale>(
        `SELECT * FROM sales
         WHERE storeId = ? AND deletedAt IS NULL
           AND createdAt >= ? AND createdAt < ?
           AND status IN ('completed','partial_refund')`,
      )
      .all(storeId, windowStart, windowEnd)
      .map((s) => ({ ts: new Date(s.createdAt).getTime(), cents: s.totalCents }));

    const refunds = getDB()
      .prepare<[string, string, string], Refund>(
        `SELECT r.* FROM refunds r
         JOIN sales s ON s.id = r.saleId
         WHERE r.storeId = ? AND s.deletedAt IS NULL
           AND r.createdAt >= ? AND r.createdAt < ?`,
      )
      .all(storeId, windowStart, windowEnd)
      .map((r) => ({ ts: new Date(r.createdAt).getTime(), cents: r.totalRefundCents }));

    const series: TrackingBucket[] = seriesRanges.map((r) => {
      const from = r.start.getTime();
      const to = r.end.getTime();
      let gross = 0;
      let net = 0;
      let count = 0;
      for (const s of sales) {
        if (s.ts >= from && s.ts < to) {
          gross += s.cents;
          net += s.cents;
          count += 1;
        }
      }
      for (const rf of refunds) {
        if (rf.ts >= from && rf.ts < to) net -= rf.cents;
      }
      return { key: r.key, label: r.label, grossCents: gross, netCents: net, count };
    });

    const topProducts = getDB()
      .prepare<[string, string, string], TrackingTopProduct>(
        `SELECT si.productId as productId, si.productName as name, si.productSku as sku,
                SUM(si.qty) as qty, SUM(si.lineTotalCents) as revenueCents
         FROM sale_items si
         JOIN sales s ON s.id = si.saleId
         WHERE s.storeId = ? AND s.deletedAt IS NULL
           AND s.createdAt >= ? AND s.createdAt < ?
           AND s.status IN ('completed','partial_refund')
         GROUP BY si.productId
         ORDER BY qty DESC, revenueCents DESC
         LIMIT 5`,
      )
      .all(storeId, currentRange.start.toISOString(), currentRange.end.toISOString());

    return {
      period,
      current: rangeTotals(storeId, currentRange.start.toISOString(), currentRange.end.toISOString()),
      previous: rangeTotals(storeId, previousRange.start.toISOString(), previousRange.end.toISOString()),
      series,
      topProducts,
    };
  },

  /** Today's profit (root/manager only). */
  todaysProfit(storeId: string): { revenueCents: number; costCents: number; profitCents: number } {
    const start = new Date();
    start.setHours(0, 0, 0, 0);
    const end = new Date(start);
    end.setDate(end.getDate() + 1);
    const rows = getDB()
      .prepare<[string, string, string], { productId: string; qty: number; sellCentsSnapshot: number; costCents: number }>(
        `SELECT si.productId, si.qty, si.sellCentsSnapshot, p.costCents
         FROM sale_items si
         JOIN sales s ON s.id = si.saleId
         JOIN products p ON p.id = si.productId
         WHERE s.storeId = ? AND s.deletedAt IS NULL
           AND s.createdAt >= ? AND s.createdAt < ?
           AND s.status IN ('completed','partial_refund')`,
      )
      .all(storeId, start.toISOString(), end.toISOString());
    let revenue = 0;
    let cost = 0;
    for (const r of rows) {
      revenue += r.qty * r.sellCentsSnapshot;
      cost += r.qty * r.costCents;
    }
    return { revenueCents: revenue, costCents: cost, profitCents: revenue - cost };
  },

  /** Range-based profit breakdown (root/manager only). */
  profitSummary(
    storeId: string,
    fromISO: string,
    toISO: string,
  ): {
    revenueCents: number;
    costCents: number;
    profitCents: number;
    unitsSold: number;
    salesCount: number;
    refundsCents: number;
    byProduct: Array<{
      productId: string;
      qty: number;
      revenueCents: number;
      costCents: number;
      profitCents: number;
    }>;
  } {
    const db = getDB();
    const rows = db
      .prepare<
        [string, string, string],
        { saleId: string; productId: string; qty: number; sellCentsSnapshot: number; costCents: number }
      >(
        `SELECT si.saleId, si.productId, si.qty, si.sellCentsSnapshot, p.costCents
         FROM sale_items si
         JOIN sales s ON s.id = si.saleId
         JOIN products p ON p.id = si.productId
         WHERE s.storeId = ? AND s.deletedAt IS NULL
           AND s.createdAt >= ? AND s.createdAt < ?
           AND s.status IN ('completed','partial_refund')`,
      )
      .all(storeId, fromISO, toISO);

    const refundsRow = db
      .prepare<[string, string, string], { total: number | null }>(
        `SELECT COALESCE(SUM(r.totalRefundCents), 0) AS total
         FROM refunds r
         JOIN sales s ON s.id = r.saleId
         WHERE r.storeId = ? AND s.deletedAt IS NULL
           AND r.createdAt >= ? AND r.createdAt < ?`,
      )
      .get(storeId, fromISO, toISO);

    let revenueCents = 0;
    let costCents = 0;
    let unitsSold = 0;
    const saleIds = new Set<string>();
    const map = new Map<
      string,
      { productId: string; qty: number; revenueCents: number; costCents: number; profitCents: number }
    >();

    for (const r of rows) {
      saleIds.add(r.saleId);
      const rev = r.qty * r.sellCentsSnapshot;
      const cost = r.qty * r.costCents;
      const profit = rev - cost;
      revenueCents += rev;
      costCents += cost;
      unitsSold += r.qty;

      const cur = map.get(r.productId) ?? {
        productId: r.productId,
        qty: 0,
        revenueCents: 0,
        costCents: 0,
        profitCents: 0,
      };
      cur.qty += r.qty;
      cur.revenueCents += rev;
      cur.costCents += cost;
      cur.profitCents += profit;
      map.set(r.productId, cur);
    }

    return {
      revenueCents,
      costCents,
      profitCents: revenueCents - costCents,
      unitsSold,
      salesCount: saleIds.size,
      refundsCents: Number(refundsRow?.total ?? 0),
      byProduct: Array.from(map.values()).sort((a, b) => b.profitCents - a.profitCents),
    };
  },
};
