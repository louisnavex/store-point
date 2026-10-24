// Procurement repository (store-scoped).
//
// Flow: supplier -> purchase order -> receipt (stock in) -> payable -> payment.
//
// Design rules enforced here:
//  - Receiving updates product stock and weighted-average cost in the same
//    SQLite transaction as the receipt row and inventory audit.
//  - Receipts are append-only; corrections are additional receipts/reversals in
//    the inventory or finance modules, never edits to history.
//  - Goods can be received on credit. `receivedCents` is the outstanding
//    payable until a supplier payment posts an immutable finance transaction.
//  - Every mutation re-checks membership + RBAC inside the transaction.

import type { Database as DB } from 'better-sqlite3';
import { getDB } from '../sqlite';
import { newId } from '../../ids';
import { writeTx, type OutboxEntry } from './_tx';
import { recordInTx, type RecordAuditInput } from './audit.repo';
import { can, rolesOf, Permission, type PermissionKey } from '../../rbac';
import { postTransactionInTx } from './finance.repo';
import {
  nowISO,
  type FinanceAccount,
  type InventoryAudit,
  type Product,
  type PurchaseOrder,
  type PurchaseOrderLine,
  type PurchaseOrderStatus,
  type PurchaseReceipt,
  type PurchaseReceiptLine,
  type Supplier,
} from '../../types';

// ---------------------------------------------------------------------------
// Read models
// ---------------------------------------------------------------------------

export interface SupplierWithStats extends Supplier {
  orderCount: number;
  openOrderCount: number;
  /** Value of stock received from this supplier (all non-cancelled orders). */
  totalReceivedCents: number;
  /** Received value not yet paid. */
  outstandingCents: number;
  lastOrderAt: string | null;
}

export interface PurchaseOrderListRow extends PurchaseOrder {
  supplierName: string;
  lineCount: number;
}

export interface PurchaseReceiptLineRow extends PurchaseReceiptLine {
  productName: string;
  productSku: string;
}

export interface PurchaseReceiptWithLines extends PurchaseReceipt {
  receivedByName: string;
  lines: PurchaseReceiptLineRow[];
}

export interface PurchaseOrderDetail {
  order: PurchaseOrder;
  supplier: Supplier;
  lines: PurchaseOrderLine[];
  receipts: PurchaseReceiptWithLines[];
}

export interface ProcurementSummary {
  supplierCount: number;
  openOrders: number;
  openValueCents: number;
  payablesCents: number;
  receivedThisMonthCents: number;
  lowStockCount: number;
}

export interface ReorderSuggestion {
  productId: string;
  name: string;
  sku: string;
  stockQty: number;
  lowStockThreshold: number;
  costCents: number;
  suggestedQty: number;
  estimatedCostCents: number;
}

export interface PurchaseOrderLineInput {
  productId: string;
  qtyOrdered: number;
  unitCostCents: number;
}

export interface ReceiveLineInput {
  lineId: string;
  qty: number;
}

// ---------------------------------------------------------------------------
// Permission / membership helpers (run inside an open transaction)
// ---------------------------------------------------------------------------

function actorRolesInTx(d: DB, storeId: string, actorId: string) {
  const user = d
    .prepare<[string], { isRoot: number }>(
      'SELECT isRoot FROM users WHERE id=? AND deletedAt IS NULL',
    )
    .get(actorId);
  if (!user) return undefined;
  if (user.isRoot === 1) return ['ROOT_ADMIN' as const];
  const membership = d
    .prepare<[string, string], { role: import('../../types').Role; rolesJson: string | null }>(
      `SELECT role, rolesJson FROM memberships
       WHERE storeId=? AND userId=? AND active=1 AND deletedAt IS NULL`,
    )
    .get(storeId, actorId);
  if (!membership) return undefined;
  return rolesOf(membership);
}

function assertPermission(
  d: DB,
  storeId: string,
  actorId: string,
  permission: PermissionKey,
): void {
  const roles = actorRolesInTx(d, storeId, actorId);
  if (!roles || !can(roles, permission)) {
    throw new Error('You do not have permission to perform this procurement action.');
  }
}

function recordAuditInTx(
  d: DB,
  input: Omit<RecordAuditInput, 'actorEmail'> & { actorId: string },
): ReturnType<typeof recordInTx> {
  const actor = d
    .prepare<[string], { email: string }>('SELECT email FROM users WHERE id=?')
    .get(input.actorId);
  return recordInTx(d, { ...input, actorEmail: actor?.email ?? null });
}

function nextOrderNumber(d: DB, storeId: string): string {
  const row = d
    .prepare<[string], { max: number | null }>(
      `SELECT MAX(CAST(SUBSTR(number, 4) AS INTEGER)) AS max
       FROM purchase_orders WHERE storeId=? AND number LIKE 'PO-%'`,
    )
    .get(storeId);
  return `PO-${String(Number(row?.max ?? 0) + 1).padStart(4, '0')}`;
}

function supplierInTx(d: DB, storeId: string, supplierId: string): Supplier {
  const supplier = d
    .prepare<[string, string], Supplier>(
      'SELECT * FROM suppliers WHERE storeId=? AND id=?',
    )
    .get(storeId, supplierId);
  if (!supplier) throw new Error('Supplier not found in this store.');
  return supplier;
}

function orderInTx(d: DB, storeId: string, orderId: string): PurchaseOrder {
  const order = d
    .prepare<[string, string], PurchaseOrder>(
      'SELECT * FROM purchase_orders WHERE storeId=? AND id=?',
    )
    .get(storeId, orderId);
  if (!order) throw new Error('Purchase order not found in this store.');
  return order;
}

// ---------------------------------------------------------------------------
// Repository
// ---------------------------------------------------------------------------

export const procurementRepo = {
  // -------------------------------------------------------------------------
  // Suppliers
  // -------------------------------------------------------------------------

  listSuppliers(storeId: string, includeArchived = false): SupplierWithStats[] {
    const rows = getDB()
      .prepare<[string], Supplier & {
        orderCount: number;
        openOrderCount: number;
        totalReceivedCents: number | null;
        outstandingCents: number | null;
        lastOrderAt: string | null;
      }>(
        `SELECT s.*,
           (SELECT COUNT(*) FROM purchase_orders po
             WHERE po.storeId=s.storeId AND po.supplierId=s.id) AS orderCount,
           (SELECT COUNT(*) FROM purchase_orders po
             WHERE po.storeId=s.storeId AND po.supplierId=s.id
               AND po.status IN ('ordered','partial')) AS openOrderCount,
           (SELECT COALESCE(SUM(po.receivedCents), 0) FROM purchase_orders po
             WHERE po.storeId=s.storeId AND po.supplierId=s.id
               AND po.status != 'cancelled') AS totalReceivedCents,
           (SELECT COALESCE(SUM(po.receivedCents), 0) FROM purchase_orders po
             WHERE po.storeId=s.storeId AND po.supplierId=s.id
               AND po.status != 'cancelled' AND po.paymentStatus='unpaid') AS outstandingCents,
           (SELECT MAX(COALESCE(po.orderedAt, po.createdAt)) FROM purchase_orders po
             WHERE po.storeId=s.storeId AND po.supplierId=s.id) AS lastOrderAt
         FROM suppliers s
         WHERE s.storeId=? ${includeArchived ? '' : "AND s.status != 'archived'"}
         ORDER BY CASE s.status WHEN 'active' THEN 0 ELSE 1 END,
                  s.name COLLATE NOCASE`,
      )
      .all(storeId);
    return rows.map((row) => ({
      ...row,
      orderCount: Number(row.orderCount),
      openOrderCount: Number(row.openOrderCount),
      totalReceivedCents: Number(row.totalReceivedCents ?? 0),
      outstandingCents: Number(row.outstandingCents ?? 0),
    }));
  },

  supplier(storeId: string, id: string): Supplier | undefined {
    return getDB()
      .prepare<[string, string], Supplier>(
        'SELECT * FROM suppliers WHERE storeId=? AND id=?',
      )
      .get(storeId, id);
  },

  createSupplier(input: {
    storeId: string;
    actorId: string;
    name: string;
    contactName?: string;
    email?: string;
    phone?: string;
    address?: string;
    notes?: string;
  }): Supplier {
    return writeTx((d) => {
      assertPermission(d, input.storeId, input.actorId, Permission.ProcurementManage);
      const name = input.name.trim();
      if (name.length < 2) throw new Error('Give the supplier a clear name.');
      if (name.length > 120) throw new Error('Supplier name is too long.');
      const duplicate = d
        .prepare<[string, string], { id: string }>(
          `SELECT id FROM suppliers
           WHERE storeId=? AND name=? COLLATE NOCASE AND status != 'archived'`,
        )
        .get(input.storeId, name);
      if (duplicate) throw new Error('An active supplier with that name already exists.');

      const now = nowISO();
      const supplier: Supplier = {
        id: newId(),
        storeId: input.storeId,
        name,
        contactName: (input.contactName ?? '').trim(),
        email: (input.email ?? '').trim(),
        phone: (input.phone ?? '').trim(),
        address: (input.address ?? '').trim(),
        notes: (input.notes ?? '').trim(),
        status: 'active',
        createdBy: input.actorId,
        createdAt: now,
        updatedAt: now,
      };
      d.prepare(
        `INSERT INTO suppliers(id,storeId,name,contactName,email,phone,address,notes,status,createdBy,createdAt,updatedAt)
         VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`,
      ).run(
        supplier.id,
        supplier.storeId,
        supplier.name,
        supplier.contactName,
        supplier.email,
        supplier.phone,
        supplier.address,
        supplier.notes,
        supplier.status,
        supplier.createdBy,
        supplier.createdAt,
        supplier.updatedAt,
      );
      const audit = recordAuditInTx(d, {
        storeId: input.storeId,
        actorId: input.actorId,
        action: 'supplier.create',
        entityType: 'Supplier',
        entityId: supplier.id,
        metadata: { name: supplier.name },
      });
      return {
        result: supplier,
        outbox: [
          { op: 'upsert', collection: 'Supplier', docId: supplier.id, payload: supplier },
          audit.outbox,
        ],
      };
    });
  },

  updateSupplier(input: {
    storeId: string;
    actorId: string;
    supplierId: string;
    name: string;
    contactName?: string;
    email?: string;
    phone?: string;
    address?: string;
    notes?: string;
  }): Supplier {
    return writeTx((d) => {
      assertPermission(d, input.storeId, input.actorId, Permission.ProcurementManage);
      const current = supplierInTx(d, input.storeId, input.supplierId);
      if (current.status === 'archived') throw new Error('Restore is not supported; create a new supplier.');
      const name = input.name.trim();
      if (name.length < 2) throw new Error('Give the supplier a clear name.');
      if (name.length > 120) throw new Error('Supplier name is too long.');
      const duplicate = d
        .prepare<[string, string, string], { id: string }>(
          `SELECT id FROM suppliers
           WHERE storeId=? AND name=? COLLATE NOCASE AND status != 'archived' AND id != ?`,
        )
        .get(input.storeId, name, input.supplierId);
      if (duplicate) throw new Error('An active supplier with that name already exists.');

      const next: Supplier = {
        ...current,
        name,
        contactName: (input.contactName ?? '').trim(),
        email: (input.email ?? '').trim(),
        phone: (input.phone ?? '').trim(),
        address: (input.address ?? '').trim(),
        notes: (input.notes ?? '').trim(),
        updatedAt: nowISO(),
      };
      d.prepare(
        `UPDATE suppliers
         SET name=?, contactName=?, email=?, phone=?, address=?, notes=?, updatedAt=?
         WHERE storeId=? AND id=?`,
      ).run(
        next.name,
        next.contactName,
        next.email,
        next.phone,
        next.address,
        next.notes,
        next.updatedAt,
        input.storeId,
        input.supplierId,
      );
      const audit = recordAuditInTx(d, {
        storeId: input.storeId,
        actorId: input.actorId,
        action: 'supplier.update',
        entityType: 'Supplier',
        entityId: next.id,
        metadata: {
          before: { name: current.name, email: current.email, phone: current.phone },
          after: { name: next.name, email: next.email, phone: next.phone },
        },
      });
      return {
        result: next,
        outbox: [
          { op: 'upsert', collection: 'Supplier', docId: next.id, payload: next },
          audit.outbox,
        ],
      };
    });
  },

  archiveSupplier(input: {
    storeId: string;
    actorId: string;
    supplierId: string;
  }): Supplier {
    return writeTx((d) => {
      assertPermission(d, input.storeId, input.actorId, Permission.ProcurementManage);
      const current = supplierInTx(d, input.storeId, input.supplierId);
      const open = d
        .prepare<[string, string], { count: number }>(
          `SELECT COUNT(*) AS count FROM purchase_orders
           WHERE storeId=? AND supplierId=? AND status IN ('draft','ordered','partial')`,
        )
        .get(input.storeId, input.supplierId);
      if (Number(open?.count ?? 0) > 0) {
        throw new Error('Receive, pay, or cancel this supplier\'s open purchase orders first.');
      }
      const next: Supplier = { ...current, status: 'archived', updatedAt: nowISO() };
      d.prepare('UPDATE suppliers SET status=?, updatedAt=? WHERE storeId=? AND id=?').run(
        next.status,
        next.updatedAt,
        input.storeId,
        input.supplierId,
      );
      const audit = recordAuditInTx(d, {
        storeId: input.storeId,
        actorId: input.actorId,
        action: 'supplier.archive',
        entityType: 'Supplier',
        entityId: next.id,
        metadata: { name: next.name },
      });
      return {
        result: next,
        outbox: [
          { op: 'upsert', collection: 'Supplier', docId: next.id, payload: next },
          audit.outbox,
        ],
      };
    });
  },

  // -------------------------------------------------------------------------
  // Purchase orders
  // -------------------------------------------------------------------------

  listPurchaseOrders(storeId: string, status?: PurchaseOrderStatus | 'all'): PurchaseOrderListRow[] {
    const filter = status && status !== 'all' ? 'AND po.status=?' : '';
    const stmt = getDB().prepare(
      `SELECT po.*, s.name AS supplierName,
         (SELECT COUNT(*) FROM purchase_order_lines l
           WHERE l.purchaseOrderId=po.id) AS lineCount
       FROM purchase_orders po
       JOIN suppliers s ON s.id=po.supplierId
       WHERE po.storeId=? ${filter}
       ORDER BY CASE po.status
                  WHEN 'draft' THEN 0 WHEN 'ordered' THEN 1 WHEN 'partial' THEN 2
                  WHEN 'received' THEN 3 ELSE 4 END,
                COALESCE(po.orderedAt, po.createdAt) DESC`,
    );
    const rows = (status && status !== 'all' ? stmt.all(storeId, status) : stmt.all(storeId)) as Array<
      PurchaseOrder & { supplierName: string; lineCount: number }
    >;
    return rows.map((row) => ({ ...row, lineCount: Number(row.lineCount) }));
  },

  purchaseOrder(storeId: string, id: string): PurchaseOrderDetail | undefined {
    const order = getDB()
      .prepare<[string, string], PurchaseOrder>(
        'SELECT * FROM purchase_orders WHERE storeId=? AND id=?',
      )
      .get(storeId, id);
    if (!order) return undefined;
    const supplier = this.supplier(storeId, order.supplierId);
    if (!supplier) return undefined;
    const lines = getDB()
      .prepare<[string, string], PurchaseOrderLine>(
        `SELECT * FROM purchase_order_lines
         WHERE storeId=? AND purchaseOrderId=? ORDER BY createdAt ASC, rowid ASC`,
      )
      .all(storeId, id);
    const receipts = getDB()
      .prepare<[string, string], PurchaseReceipt & { receivedByName: string | null }>(
        `SELECT r.*, u.name AS receivedByName
         FROM purchase_receipts r
         LEFT JOIN users u ON u.id=r.receivedBy
         WHERE r.storeId=? AND r.purchaseOrderId=?
         ORDER BY r.createdAt DESC`,
      )
      .all(storeId, id);
    const lineStmt = getDB().prepare<[string], PurchaseReceiptLineRow>(
      `SELECT rl.*, l.productName AS productName, l.productSku AS productSku
       FROM purchase_receipt_lines rl
       JOIN purchase_order_lines l ON l.id=rl.purchaseOrderLineId
       WHERE rl.receiptId=? ORDER BY rl.createdAt ASC`,
    );
    return {
      order,
      supplier,
      lines,
      receipts: receipts.map((receipt) => ({
        ...receipt,
        receivedByName: receipt.receivedByName ?? 'Unknown user',
        lines: lineStmt.all(receipt.id),
      })),
    };
  },

  summary(storeId: string): ProcurementSummary {
    const monthStart = new Date();
    monthStart.setDate(1);
    monthStart.setHours(0, 0, 0, 0);
    const row = getDB()
      .prepare<[string, string, string, string, string, string], {
        supplierCount: number;
        openOrders: number;
        openValueCents: number | null;
        payablesCents: number | null;
        receivedThisMonthCents: number | null;
      }>(
        `SELECT
           (SELECT COUNT(*) FROM suppliers
             WHERE storeId=? AND status='active') AS supplierCount,
           (SELECT COUNT(*) FROM purchase_orders
             WHERE storeId=? AND status IN ('ordered','partial')) AS openOrders,
           (SELECT COALESCE(SUM(totalCents), 0) FROM purchase_orders
             WHERE storeId=? AND status IN ('ordered','partial')) AS openValueCents,
           (SELECT COALESCE(SUM(receivedCents), 0) FROM purchase_orders
             WHERE storeId=? AND status != 'cancelled' AND paymentStatus='unpaid') AS payablesCents,
           (SELECT COALESCE(SUM(rl.qty * rl.unitCostCents), 0)
              FROM purchase_receipt_lines rl
             WHERE rl.storeId=? AND rl.createdAt >= ?) AS receivedThisMonthCents`,
      )
      .get(storeId, storeId, storeId, storeId, storeId, monthStart.toISOString());
    const lowStock = getDB()
      .prepare<[string], { count: number }>(
        `SELECT COUNT(*) AS count FROM products
         WHERE storeId=? AND deletedAt IS NULL AND active=1 AND trackStock=1
           AND stockQty <= lowStockThreshold`,
      )
      .get(storeId);
    return {
      supplierCount: Number(row?.supplierCount ?? 0),
      openOrders: Number(row?.openOrders ?? 0),
      openValueCents: Number(row?.openValueCents ?? 0),
      payablesCents: Number(row?.payablesCents ?? 0),
      receivedThisMonthCents: Number(row?.receivedThisMonthCents ?? 0),
      lowStockCount: Number(lowStock?.count ?? 0),
    };
  },

  reorderSuggestions(storeId: string): ReorderSuggestion[] {
    const rows = getDB()
      .prepare<[string], {
        id: string;
        name: string;
        sku: string;
        stockQty: number;
        lowStockThreshold: number;
        costCents: number;
      }>(
        `SELECT id, name, sku, stockQty, lowStockThreshold, costCents
         FROM products
         WHERE storeId=? AND deletedAt IS NULL AND active=1 AND trackStock=1
           AND stockQty <= lowStockThreshold
         ORDER BY (stockQty - lowStockThreshold) ASC, name COLLATE NOCASE`,
      )
      .all(storeId);
    return rows.map((product) => {
      const suggestedQty = Math.max(1, product.lowStockThreshold * 2 - product.stockQty);
      return {
        productId: product.id,
        name: product.name,
        sku: product.sku,
        stockQty: product.stockQty,
        lowStockThreshold: product.lowStockThreshold,
        costCents: product.costCents,
        suggestedQty,
        estimatedCostCents: suggestedQty * product.costCents,
      };
    });
  },

  createPurchaseOrder(input: {
    storeId: string;
    actorId: string;
    supplierId: string;
    expectedAt?: string | null;
    notes?: string;
    place?: boolean;
    lines: PurchaseOrderLineInput[];
  }): PurchaseOrder {
    return writeTx((d) => {
      assertPermission(d, input.storeId, input.actorId, Permission.ProcurementManage);
      const supplier = supplierInTx(d, input.storeId, input.supplierId);
      if (supplier.status === 'archived') throw new Error('Choose an active supplier.');

      const rawLines = input.lines ?? [];
      if (rawLines.length === 0) throw new Error('Add at least one product to the purchase order.');
      if (rawLines.length > 100) throw new Error('A purchase order can have at most 100 lines.');

      const store = d
        .prepare<[string], { currency: string }>(
          'SELECT currency FROM stores WHERE id=? AND deletedAt IS NULL',
        )
        .get(input.storeId);
      if (!store) throw new Error('Store not found.');

      const expectedAt = input.expectedAt || null;
      if (expectedAt && Number.isNaN(new Date(expectedAt).getTime())) {
        throw new Error('Invalid expected date.');
      }

      const seen = new Set<string>();
      let totalCents = 0;
      const normalized: Array<PurchaseOrderLineInput & {
        productName: string;
        productSku: string;
        lineTotalCents: number;
      }> = [];
      for (const line of rawLines) {
        if (!line.productId || seen.has(line.productId)) {
          throw new Error('Each product can appear only once on a purchase order.');
        }
        seen.add(line.productId);
        if (!Number.isInteger(line.qtyOrdered) || line.qtyOrdered <= 0) {
          throw new Error('Order quantities must be positive whole units.');
        }
        if (!Number.isInteger(line.unitCostCents) || line.unitCostCents < 0) {
          throw new Error('Unit costs must be zero or more.');
        }
        const product = d
          .prepare<[string, string], Product>(
            'SELECT * FROM products WHERE storeId=? AND id=? AND deletedAt IS NULL',
          )
          .get(input.storeId, line.productId);
        if (!product) throw new Error('A product on this order was not found in this store.');
        if (product.trackStock !== 1) throw new Error(`"${product.name}" does not track stock.`);
        const lineTotalCents = line.qtyOrdered * line.unitCostCents;
        totalCents += lineTotalCents;
        normalized.push({
          ...line,
          productName: product.name,
          productSku: product.sku,
          lineTotalCents,
        });
      }

      const now = nowISO();
      const placed = input.place !== false;
      const order: PurchaseOrder = {
        id: newId(),
        storeId: input.storeId,
        supplierId: supplier.id,
        number: nextOrderNumber(d, input.storeId),
        status: placed ? 'ordered' : 'draft',
        currency: store.currency,
        orderedAt: placed ? now : null,
        expectedAt,
        receivedAt: null,
        cancelledAt: null,
        notes: (input.notes ?? '').trim().slice(0, 500),
        paymentStatus: 'unpaid',
        paidAt: null,
        paidFromAccountId: null,
        paymentTransactionId: null,
        subtotalCents: totalCents,
        totalCents,
        receivedCents: 0,
        createdBy: input.actorId,
        createdAt: now,
        updatedAt: now,
      };
      d.prepare(
        `INSERT INTO purchase_orders(
           id,storeId,supplierId,number,status,currency,orderedAt,expectedAt,receivedAt,cancelledAt,
           notes,paymentStatus,paidAt,paidFromAccountId,paymentTransactionId,
           subtotalCents,totalCents,receivedCents,createdBy,createdAt,updatedAt
         ) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      ).run(
        order.id,
        order.storeId,
        order.supplierId,
        order.number,
        order.status,
        order.currency,
        order.orderedAt,
        order.expectedAt,
        order.receivedAt,
        order.cancelledAt,
        order.notes,
        order.paymentStatus,
        order.paidAt,
        order.paidFromAccountId,
        order.paymentTransactionId,
        order.subtotalCents,
        order.totalCents,
        order.receivedCents,
        order.createdBy,
        order.createdAt,
        order.updatedAt,
      );

      const outbox: OutboxEntry[] = [
        { op: 'upsert', collection: 'PurchaseOrder', docId: order.id, payload: order },
      ];
      const lineStmt = d.prepare(
        `INSERT INTO purchase_order_lines(
           id,storeId,purchaseOrderId,productId,productName,productSku,
           qtyOrdered,qtyReceived,unitCostCents,lineTotalCents,createdAt,updatedAt
         ) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`,
      );
      for (const line of normalized) {
        const row: PurchaseOrderLine = {
          id: newId(),
          storeId: input.storeId,
          purchaseOrderId: order.id,
          productId: line.productId,
          productName: line.productName,
          productSku: line.productSku,
          qtyOrdered: line.qtyOrdered,
          qtyReceived: 0,
          unitCostCents: line.unitCostCents,
          lineTotalCents: line.lineTotalCents,
          createdAt: now,
          updatedAt: now,
        };
        lineStmt.run(
          row.id,
          row.storeId,
          row.purchaseOrderId,
          row.productId,
          row.productName,
          row.productSku,
          row.qtyOrdered,
          row.qtyReceived,
          row.unitCostCents,
          row.lineTotalCents,
          row.createdAt,
          row.updatedAt,
        );
        outbox.push({ op: 'upsert', collection: 'PurchaseOrderLine', docId: row.id, payload: row });
      }

      const audit = recordAuditInTx(d, {
        storeId: input.storeId,
        actorId: input.actorId,
        action: 'procurement.order_create',
        entityType: 'PurchaseOrder',
        entityId: order.id,
        metadata: {
          number: order.number,
          supplierId: supplier.id,
          supplierName: supplier.name,
          totalCents: order.totalCents,
          lineCount: normalized.length,
          placed,
        },
      });
      outbox.push(audit.outbox);
      return { result: order, outbox };
    });
  },

  placePurchaseOrder(input: {
    storeId: string;
    actorId: string;
    purchaseOrderId: string;
  }): PurchaseOrder {
    return writeTx((d) => {
      assertPermission(d, input.storeId, input.actorId, Permission.ProcurementManage);
      const current = orderInTx(d, input.storeId, input.purchaseOrderId);
      if (current.status !== 'draft') throw new Error('Only a draft order can be placed.');
      const now = nowISO();
      const next: PurchaseOrder = {
        ...current,
        status: 'ordered',
        orderedAt: now,
        updatedAt: now,
      };
      d.prepare(
        'UPDATE purchase_orders SET status=?, orderedAt=?, updatedAt=? WHERE storeId=? AND id=?',
      ).run(next.status, next.orderedAt, next.updatedAt, input.storeId, next.id);
      const audit = recordAuditInTx(d, {
        storeId: input.storeId,
        actorId: input.actorId,
        action: 'procurement.order_place',
        entityType: 'PurchaseOrder',
        entityId: next.id,
        metadata: { number: next.number },
      });
      return {
        result: next,
        outbox: [
          { op: 'upsert', collection: 'PurchaseOrder', docId: next.id, payload: next },
          audit.outbox,
        ],
      };
    });
  },

  cancelPurchaseOrder(input: {
    storeId: string;
    actorId: string;
    purchaseOrderId: string;
  }): PurchaseOrder {
    return writeTx((d) => {
      assertPermission(d, input.storeId, input.actorId, Permission.ProcurementManage);
      const current = orderInTx(d, input.storeId, input.purchaseOrderId);
      if (!['draft', 'ordered'].includes(current.status)) {
        throw new Error('Only a draft or ordered purchase order can be cancelled.');
      }
      const receipts = d
        .prepare<[string, string], { count: number }>(
          'SELECT COUNT(*) AS count FROM purchase_receipts WHERE storeId=? AND purchaseOrderId=?',
        )
        .get(input.storeId, current.id);
      if (Number(receipts?.count ?? 0) > 0) {
        throw new Error('This order already has stock receipts and cannot be cancelled.');
      }
      const now = nowISO();
      const next: PurchaseOrder = {
        ...current,
        status: 'cancelled',
        cancelledAt: now,
        updatedAt: now,
      };
      d.prepare(
        'UPDATE purchase_orders SET status=?, cancelledAt=?, updatedAt=? WHERE storeId=? AND id=?',
      ).run(next.status, next.cancelledAt, next.updatedAt, input.storeId, next.id);
      const audit = recordAuditInTx(d, {
        storeId: input.storeId,
        actorId: input.actorId,
        action: 'procurement.order_cancel',
        entityType: 'PurchaseOrder',
        entityId: next.id,
        metadata: { number: next.number },
      });
      return {
        result: next,
        outbox: [
          { op: 'upsert', collection: 'PurchaseOrder', docId: next.id, payload: next },
          audit.outbox,
        ],
      };
    });
  },

  // -------------------------------------------------------------------------
  // Receiving
  // -------------------------------------------------------------------------

  receivePurchaseOrder(input: {
    storeId: string;
    actorId: string;
    purchaseOrderId: string;
    lines: ReceiveLineInput[];
    note?: string;
    paidFromAccountId?: string | null;
    occurredAt?: string;
  }): PurchaseOrder {
    return writeTx((d) => {
      assertPermission(d, input.storeId, input.actorId, Permission.ProcurementReceive);
      assertPermission(d, input.storeId, input.actorId, Permission.StockAdjust);
      const current = orderInTx(d, input.storeId, input.purchaseOrderId);
      if (!['ordered', 'partial'].includes(current.status)) {
        throw new Error('Only an ordered or partially received purchase order can receive stock.');
      }
      const supplier = supplierInTx(d, input.storeId, current.supplierId);
      const rawLines = input.lines ?? [];
      if (rawLines.length === 0) throw new Error('Add at least one quantity to receive.');

      const paidFromAccountId = input.paidFromAccountId || null;
      let account: FinanceAccount | null = null;
      if (paidFromAccountId) {
        assertPermission(d, input.storeId, input.actorId, Permission.ProcurementPay);
        assertPermission(d, input.storeId, input.actorId, Permission.FinanceTransactionWrite);
        account = d
          .prepare<[string, string], FinanceAccount>(
            'SELECT * FROM finance_accounts WHERE storeId=? AND id=?',
          )
          .get(input.storeId, paidFromAccountId) ?? null;
        if (!account) throw new Error('Payment account not found in this store.');
        if (account.status === 'archived') throw new Error('Cannot pay from an archived account.');
      }

      const occurredAt = input.occurredAt ?? nowISO();
      if (Number.isNaN(new Date(occurredAt).getTime())) throw new Error('Invalid payment date.');
      const now = nowISO();
      const note = (input.note ?? '').trim().slice(0, 300);
      const receipts = d
        .prepare<[string, string], { count: number }>(
          'SELECT COUNT(*) AS count FROM purchase_receipts WHERE storeId=? AND purchaseOrderId=?',
        )
        .get(input.storeId, current.id);
      const receipt: PurchaseReceipt = {
        id: newId(),
        storeId: input.storeId,
        purchaseOrderId: current.id,
        receivedBy: input.actorId,
        note,
        createdAt: now,
      };
      d.prepare(
        `INSERT INTO purchase_receipts(id,storeId,purchaseOrderId,receivedBy,note,createdAt)
         VALUES(?,?,?,?,?,?)`,
      ).run(
        receipt.id,
        receipt.storeId,
        receipt.purchaseOrderId,
        receipt.receivedBy,
        receipt.note,
        receipt.createdAt,
      );
      const outbox: OutboxEntry[] = [
        { op: 'upsert', collection: 'PurchaseReceipt', docId: receipt.id, payload: receipt },
      ];

      const seen = new Set<string>();
      let addedCents = 0;
      for (const line of rawLines) {
        if (!line.lineId || seen.has(line.lineId)) {
          throw new Error('Each purchase-order line can be received only once per receipt.');
        }
        seen.add(line.lineId);
        if (!Number.isInteger(line.qty) || line.qty <= 0) {
          throw new Error('Received quantities must be positive whole units.');
        }
        const orderLine = d
          .prepare<[string, string, string], PurchaseOrderLine>(
            `SELECT * FROM purchase_order_lines
             WHERE storeId=? AND purchaseOrderId=? AND id=?`,
          )
          .get(input.storeId, current.id, line.lineId);
        if (!orderLine) throw new Error('A receiving line was not found on this purchase order.');
        const remaining = orderLine.qtyOrdered - orderLine.qtyReceived;
        if (line.qty > remaining) {
          throw new Error(`Cannot receive more than the ${remaining} remaining unit(s) of "${orderLine.productName}".`);
        }
        const product = d
          .prepare<[string, string], Product>(
            'SELECT * FROM products WHERE storeId=? AND id=? AND deletedAt IS NULL',
          )
          .get(input.storeId, orderLine.productId);
        if (!product) throw new Error(`"${orderLine.productName}" is no longer in this store.`);
        if (product.trackStock !== 1) throw new Error(`"${product.name}" does not track stock.`);

        const nextQty = product.stockQty + line.qty;
        const nextCost = nextQty > 0
          ? Math.round(
              (product.stockQty * product.costCents + line.qty * orderLine.unitCostCents) / nextQty,
            )
          : product.costCents;
        const nextProduct: Product = {
          ...product,
          stockQty: nextQty,
          costCents: nextCost,
          updatedAt: now,
        };
        d.prepare('UPDATE products SET stockQty=?, costCents=?, updatedAt=? WHERE id=?').run(
          nextProduct.stockQty,
          nextProduct.costCents,
          nextProduct.updatedAt,
          nextProduct.id,
        );
        const inventoryAudit: InventoryAudit = {
          id: newId(),
          storeId: input.storeId,
          productId: product.id,
          actorId: input.actorId,
          delta: line.qty,
          beforeQty: product.stockQty,
          afterQty: nextQty,
          reason: `Purchase order ${current.number} received`.slice(0, 240),
          createdAt: now,
        };
        d.prepare(
          `INSERT INTO inventory_audit(id,storeId,productId,actorId,delta,beforeQty,afterQty,reason,createdAt)
           VALUES(?,?,?,?,?,?,?,?,?)`,
        ).run(
          inventoryAudit.id,
          inventoryAudit.storeId,
          inventoryAudit.productId,
          inventoryAudit.actorId,
          inventoryAudit.delta,
          inventoryAudit.beforeQty,
          inventoryAudit.afterQty,
          inventoryAudit.reason,
          inventoryAudit.createdAt,
        );

        const nextLine: PurchaseOrderLine = {
          ...orderLine,
          qtyReceived: orderLine.qtyReceived + line.qty,
          updatedAt: now,
        };
        d.prepare(
          'UPDATE purchase_order_lines SET qtyReceived=?, updatedAt=? WHERE storeId=? AND id=?',
        ).run(nextLine.qtyReceived, nextLine.updatedAt, input.storeId, nextLine.id);

        const receiptLine: PurchaseReceiptLine = {
          id: newId(),
          storeId: input.storeId,
          receiptId: receipt.id,
          purchaseOrderLineId: orderLine.id,
          productId: orderLine.productId,
          qty: line.qty,
          unitCostCents: orderLine.unitCostCents,
          createdAt: now,
        };
        d.prepare(
          `INSERT INTO purchase_receipt_lines(
             id,storeId,receiptId,purchaseOrderLineId,productId,qty,unitCostCents,createdAt
           ) VALUES(?,?,?,?,?,?,?,?)`,
        ).run(
          receiptLine.id,
          receiptLine.storeId,
          receiptLine.receiptId,
          receiptLine.purchaseOrderLineId,
          receiptLine.productId,
          receiptLine.qty,
          receiptLine.unitCostCents,
          receiptLine.createdAt,
        );

        addedCents += line.qty * orderLine.unitCostCents;
        outbox.push(
          { op: 'upsert', collection: 'Product', docId: nextProduct.id, payload: nextProduct },
          { op: 'upsert', collection: 'InventoryAudit', docId: inventoryAudit.id, payload: inventoryAudit },
          { op: 'upsert', collection: 'PurchaseOrderLine', docId: nextLine.id, payload: nextLine },
          { op: 'upsert', collection: 'PurchaseReceiptLine', docId: receiptLine.id, payload: receiptLine },
        );
      }

      const receivedCents = current.receivedCents + addedCents;
      const complete = receivedCents >= current.totalCents;
      if (account && !complete) {
        throw new Error('Receive the full order before paying the supplier.');
      }
      let next: PurchaseOrder = {
        ...current,
        receivedCents,
        status: complete ? 'received' : 'partial',
        receivedAt: complete ? current.receivedAt ?? now : current.receivedAt,
        updatedAt: now,
      };

      if (account) {
        next = payOrderInTx(d, next, supplier, account, input.actorId, occurredAt, outbox).order;
      } else {
        d.prepare(
          `UPDATE purchase_orders
           SET status=?, receivedCents=?, receivedAt=?, updatedAt=?
           WHERE storeId=? AND id=?`,
        ).run(next.status, next.receivedCents, next.receivedAt, next.updatedAt, input.storeId, next.id);
        outbox.push({ op: 'upsert', collection: 'PurchaseOrder', docId: next.id, payload: next });
      }

      const audit = recordAuditInTx(d, {
        storeId: input.storeId,
        actorId: input.actorId,
        action: 'procurement.receive',
        entityType: 'PurchaseOrder',
        entityId: next.id,
        metadata: {
          number: next.number,
          supplierId: supplier.id,
          supplierName: supplier.name,
          receiptId: receipt.id,
          receiptCount: Number(receipts?.count ?? 0) + 1,
          addedCents,
          receivedCents: next.receivedCents,
          paid: Boolean(account),
        },
      });
      outbox.push(audit.outbox);
      return { result: next, outbox };
    });
  },

  // -------------------------------------------------------------------------
  // Payables / supplier payments
  // -------------------------------------------------------------------------

  payPurchaseOrder(input: {
    storeId: string;
    actorId: string;
    purchaseOrderId: string;
    accountId: string;
    occurredAt?: string;
  }): PurchaseOrder {
    return writeTx((d) => {
      assertPermission(d, input.storeId, input.actorId, Permission.ProcurementPay);
      assertPermission(d, input.storeId, input.actorId, Permission.FinanceTransactionWrite);
      const current = orderInTx(d, input.storeId, input.purchaseOrderId);
      if (current.status === 'cancelled') throw new Error('A cancelled order cannot be paid.');
      if (current.paymentStatus === 'paid') throw new Error('This purchase order is already paid.');
      if (current.status !== 'received' || current.receivedCents < current.totalCents) {
        throw new Error('Receive the full order before paying the supplier.');
      }
      const supplier = supplierInTx(d, input.storeId, current.supplierId);
      const account = d
        .prepare<[string, string], FinanceAccount>(
          'SELECT * FROM finance_accounts WHERE storeId=? AND id=?',
        )
        .get(input.storeId, input.accountId);
      if (!account) throw new Error('Payment account not found in this store.');
      if (account.status === 'archived') throw new Error('Cannot pay from an archived account.');
      const occurredAt = input.occurredAt ?? nowISO();
      if (Number.isNaN(new Date(occurredAt).getTime())) throw new Error('Invalid payment date.');
      const outbox: OutboxEntry[] = [];
      const paid = payOrderInTx(d, current, supplier, account, input.actorId, occurredAt, outbox);
      return { result: paid.order, outbox };
    });
  },
};

/**
 * Post the supplier payment for all value received so far and mark the order
 * paid, in the caller's transaction. `receivedCents` is the payable amount;
 * partial payments are intentionally not supported yet.
 */
function payOrderInTx(
  d: DB,
  order: PurchaseOrder,
  supplier: Supplier,
  account: FinanceAccount,
  actorId: string,
  occurredAt: string,
  outbox: OutboxEntry[],
): { order: PurchaseOrder } {
  if (order.status !== 'received' || order.receivedCents < order.totalCents) {
    throw new Error('Receive the full order before paying the supplier.');
  }
  const existing = d
    .prepare<[string, string], { id: string }>(
      `SELECT id FROM finance_transactions
       WHERE storeId=? AND sourceType='PurchaseOrder' AND sourceId=? AND type='expense'`,
    )
    .get(order.storeId, order.id);
  if (existing) {
    const paid = d
      .prepare<[string, string], PurchaseOrder>(
        'SELECT * FROM purchase_orders WHERE storeId=? AND id=?',
      )
      .get(order.storeId, order.id);
    if (paid?.paymentStatus === 'paid') {
      outbox.push({ op: 'upsert', collection: 'PurchaseOrder', docId: paid.id, payload: paid });
      return { order: paid };
    }
    throw new Error('A supplier payment already exists for this purchase order.');
  }

  const now = nowISO();
  const description = `Supplier payment · ${order.number} · ${supplier.name}`;
  const posted = postTransactionInTx(d, {
    storeId: order.storeId,
    type: 'expense',
    category: 'supplier_payment',
    description,
    amountCents: order.receivedCents,
    occurredAt,
    createdBy: actorId,
    sourceType: 'PurchaseOrder',
    sourceId: order.id,
    metadata: {
      purchaseOrderId: order.id,
      number: order.number,
      supplierId: supplier.id,
      supplierName: supplier.name,
      accountId: account.id,
      accountName: account.name,
    },
    entries: [
      {
        accountId: account.id,
        amountCents: -order.receivedCents,
        memo: description,
      },
    ],
  });
  outbox.push(...posted.outbox);

  const next: PurchaseOrder = {
    ...order,
    paymentStatus: 'paid',
    paidAt: occurredAt,
    paidFromAccountId: account.id,
    paymentTransactionId: posted.transaction.id,
    updatedAt: now,
  };
  d.prepare(
    `UPDATE purchase_orders
     SET status=?, receivedCents=?, receivedAt=?, paymentStatus=?, paidAt=?,
         paidFromAccountId=?, paymentTransactionId=?, updatedAt=?
     WHERE storeId=? AND id=?`,
  ).run(
    next.status,
    next.receivedCents,
    next.receivedAt,
    next.paymentStatus,
    next.paidAt,
    next.paidFromAccountId,
    next.paymentTransactionId,
    next.updatedAt,
    next.storeId,
    next.id,
  );
  outbox.push({ op: 'upsert', collection: 'PurchaseOrder', docId: next.id, payload: next });

  const audit = recordAuditInTx(d, {
    storeId: order.storeId,
    actorId,
    action: 'procurement.payment',
    entityType: 'PurchaseOrder',
    entityId: next.id,
    metadata: {
      number: next.number,
      supplierId: supplier.id,
      supplierName: supplier.name,
      accountId: account.id,
      accountName: account.name,
      amountCents: next.receivedCents,
      transactionId: posted.transaction.id,
    },
  });
  outbox.push(audit.outbox);
  return { order: next };
}
