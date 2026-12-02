// RBAC: roles -> permission keys. Code-defined for V1 (we can move to DB later).
// Field-level visibility helpers (e.g. SALES_AGENT never sees `costCents`).

import type { Role } from './types';
import type { Product } from './types';
import { ROLES } from './types';

export const Permission = {
  StoreSelect: 'store:select',
  StoreManage: 'store:manage',
  StoreBrand: 'store:brand',
  UsersManage: 'users:manage',
  ProductsRead: 'products:read',
  ProductsReadCost: 'products:read-cost',
  ProductsWrite: 'products:write',
  StockAdjust: 'stock:adjust',
  CustomersRead: 'customers:read',
  CustomersWrite: 'customers:write',
  SalesCreate: 'sales:create',
  SalesRefund: 'sales:refund',
  SalesRead: 'sales:read',
  /** Purge a mistaken sale record — ROOT_ADMIN only. Guards against a
   *  fraudulent store manager wiping transactions to hide money movement. */
  SalesPurge: 'sales:purge',
  /** See purged sale records (hidden from everyday sales RBAC). */
  SalesPurgedRead: 'sales:purged-read',
  ReportsCashup: 'reports:cashup',
  ReportsProfit: 'reports:profit',
  /** View accounts, balances, statements, and finance summaries. */
  FinanceRead: 'finance:read',
  /** Create, rename, re-map, or archive money accounts. */
  FinanceAccountsManage: 'finance:accounts-manage',
  /** Record money out (expenses/withdrawals), money in, and restock purchases. */
  FinanceTransactionWrite: 'finance:transaction-write',
  /** Move money between accounts (both legs are posted atomically). */
  FinanceTransfer: 'finance:transfer',
  /** Record a physical cash count and its variance. */
  FinanceReconcile: 'finance:reconcile',
  /** Post ledger corrections/reversals, opening balances, and historical backfill. */
  FinanceAdjust: 'finance:adjust',
  /** Root-only consolidated view across every store on the platform. */
  FinancePlatformRead: 'finance:platform-read',
  /** View suppliers, purchase orders, receiving history, and payables. */
  ProcurementRead: 'procurement:read',
  /** Create/edit suppliers and draft/place/cancel purchase orders. */
  ProcurementManage: 'procurement:manage',
  /** Receive stock against a purchase order (also needs StockAdjust). */
  ProcurementReceive: 'procurement:receive',
  /** Pay a supplier from a finance account (also needs FinanceTransactionWrite). */
  ProcurementPay: 'procurement:pay',
  /** View the public storefront configuration, branding, analytics, and settings. */
  StorefrontRead: 'storefront:read',
  /** Configure domain, theme, white-label branding, checkout/payments, and shipping. */
  StorefrontManage: 'storefront:manage',
  /** Publish/unpublish, feature, price, and add gallery photos for storefront products. */
  StorefrontProductsManage: 'storefront:products',
  /** Confirm payment, cancel unpaid orders, and record fulfillment/tracking for online orders. */
  StorefrontOrdersManage: 'storefront:orders',
  /** Create, toggle, and remove storefront promo codes. */
  StorefrontPromotionsManage: 'storefront:promotions',
  /** View customer inquiries submitted via the storefront contact form. */
  StorefrontInquiriesRead: 'storefront:inquiries-read',
  /** Triage customer inquiries (mark read, unread, replied). */
  StorefrontInquiriesManage: 'storefront:inquiries-manage',
  /** Soft-delete customer inquiries (spam / resolved cleanup; kept in audit log). */
  StorefrontInquiriesDelete: 'storefront:inquiries-delete',
  SyncStatus: 'sync:status',
  MessagingRead: 'messaging:read',
  MessagingWrite: 'messaging:write',
  MessagingDirect: 'messaging:direct',
  MessagingAnnouncement: 'messaging:announcement',
  MessagingModerate: 'messaging:moderate',
  MessagingAudit: 'messaging:audit',
  /** Add, edit, and remove store custom emojis and quick responses. */
  MessagingCustomize: 'messaging:customize',
  GlobalAnnouncementManage: 'global-announcement:manage',
  AuditRead: 'audit:read',
} as const;
export type PermissionKey = (typeof Permission)[keyof typeof Permission];

export { ROLES };

export const ROLE_PERMISSIONS: Record<Role, PermissionKey[]> = {
  ROOT_ADMIN: Object.values(Permission),
  MANAGER: [
    Permission.StoreSelect,
    Permission.StoreBrand,
    Permission.UsersManage,
    Permission.ProductsRead,
    Permission.ProductsReadCost,
    Permission.ProductsWrite,
    Permission.StockAdjust,
    Permission.CustomersRead,
    Permission.CustomersWrite,
    Permission.SalesCreate,
    Permission.SalesRefund,
    Permission.SalesRead,
    Permission.SalesPurgedRead,
    Permission.ReportsCashup,
    Permission.ReportsProfit,
    Permission.FinanceRead,
    Permission.FinanceAccountsManage,
    Permission.FinanceTransactionWrite,
    Permission.FinanceTransfer,
    Permission.FinanceReconcile,
    Permission.ProcurementRead,
    Permission.ProcurementManage,
    Permission.ProcurementReceive,
    Permission.ProcurementPay,
    Permission.StorefrontRead,
    Permission.StorefrontManage,
    Permission.StorefrontProductsManage,
    Permission.StorefrontOrdersManage,
    Permission.StorefrontPromotionsManage,
    Permission.StorefrontInquiriesRead,
    Permission.StorefrontInquiriesManage,
    Permission.StorefrontInquiriesDelete,
    Permission.MessagingRead,
    Permission.MessagingWrite,
    Permission.MessagingDirect,
    Permission.MessagingAnnouncement,
    Permission.MessagingModerate,
    Permission.MessagingAudit,
    Permission.MessagingCustomize,
    Permission.AuditRead,
  ],
  INVENTORY: [
    Permission.StoreSelect,
    Permission.ProductsRead,
    Permission.StockAdjust,
    Permission.CustomersRead,
    Permission.ProcurementRead,
    Permission.ProcurementManage,
    Permission.ProcurementReceive,
    Permission.StorefrontProductsManage,
    Permission.MessagingRead,
    Permission.MessagingWrite,
  ],
  SALES_AGENT: [
    Permission.StoreSelect,
    Permission.ProductsRead,
    Permission.CustomersRead,
    Permission.CustomersWrite,
    Permission.SalesCreate,
    // Till staff handle returns at the counter, so they need the refund action
    // (previously manager-only, which left agents unable to correct a sale).
    Permission.SalesRefund,
    Permission.SalesRead,
    Permission.StorefrontOrdersManage,
    Permission.StorefrontInquiriesRead,
    Permission.StorefrontInquiriesManage,
    Permission.MessagingRead,
    Permission.MessagingWrite,
  ],
  VIEWER: [
    Permission.StoreSelect,
    Permission.ProductsRead,
    Permission.CustomersRead,
    Permission.SalesRead,
    Permission.MessagingRead,
  ],
};

export function can(role: Role | Role[] | undefined, perm: PermissionKey): boolean {
  if (!role) return false;
  const roles = Array.isArray(role) ? role : [role];
  return roles.some((r) => ROLE_PERMISSIONS[r]?.includes(perm));
}

export function canAny(role: Role | Role[] | undefined, perms: PermissionKey[]): boolean {
  return perms.some((p) => can(role, p));
}

/**
 * Strip out cost fields from a product so SALES_AGENT never sees internal price.
 */
export function stripProduct(
  p: Product,
  role: Role | Role[] | undefined,
): Partial<Product> & {
  id: string;
  name: string;
  sku: string;
  sellCents: number;
  stockQty: number;
  active: 0 | 1;
} {
  const base = {
    id: p.id,
    sku: p.sku,
    name: p.name,
    sellCents: p.sellCents,
    stockQty: p.stockQty,
    active: p.active,
    description: p.description,
    lowStockThreshold: p.lowStockThreshold,
  };
  if (can(role, Permission.ProductsReadCost)) {
    return { ...base, costCents: p.costCents };
  }
  return base;
}

export function stripProductList(products: Product[], role: Role | undefined) {
  return products.map((p) => stripProduct(p, role));
}

export function canSeeCost(role: Role | Role[] | undefined): boolean {
  return can(role, Permission.ProductsReadCost);
}

export function canSeeProfit(role: Role | Role[] | undefined): boolean {
  return can(role, Permission.ReportsProfit);
}

export const ROLE_LABEL: Record<Role, string> = {
  ROOT_ADMIN: 'Root Admin',
  MANAGER: 'Manager',
  INVENTORY: 'Inventory',
  SALES_AGENT: 'Sales Agent',
  VIEWER: 'Viewer',
};
export const ROLE_DESCRIPTION: Record<Role, string> = {
  ROOT_ADMIN: 'Full access to all stores and platform settings.',
  MANAGER: 'Manages products, pricing, staff, brand, and reports for their store.',
  INVENTORY: 'Handles stock in/out and product listings.',
  SALES_AGENT: 'Processes sales at the till — search products, build carts, complete checkouts.',
  VIEWER: 'Read-only access to products, customers, and sales.',
};

/** Higher value = more privileged. Used to pick a display role for multi-role users. */
export const ROLE_PRECEDENCE: Record<Role, number> = {
  ROOT_ADMIN: 5,
  MANAGER: 4,
  INVENTORY: 3,
  SALES_AGENT: 2,
  VIEWER: 1,
};

/** Normalize a single role or a list of roles into a de-duplicated, validated array. */
export function normalizeRoles(roles: Role[] | Role | undefined): Role[] {
  if (!roles) return [];
  const arr = Array.isArray(roles) ? roles : [roles];
  const seen = new Set<Role>();
  const out: Role[] = [];
  for (const r of arr) {
    if (ROLES.includes(r) && !seen.has(r)) {
      seen.add(r);
      out.push(r);
    }
  }
  return out;
}

/** Pick the highest-precedence role for display purposes. */
export function primaryRole(roles: Role[] | Role | undefined): Role {
  const arr = normalizeRoles(roles);
  if (arr.length === 0) return 'VIEWER';
  return [...arr].sort((a, b) => ROLE_PRECEDENCE[b] - ROLE_PRECEDENCE[a])[0];
}

/** Human label for one or more roles, e.g. "Sales Agent + Inventory". */
export function rolesLabel(roles: Role[] | Role | undefined): string {
  const arr = normalizeRoles(roles);
  if (arr.length === 0) return ROLE_LABEL.VIEWER;
  const sorted = [...arr].sort((a, b) => ROLE_PRECEDENCE[b] - ROLE_PRECEDENCE[a]);
  return sorted.map((r) => ROLE_LABEL[r]).join(' + ');
}

/**
 * Resolve the effective role list for a membership row. Prefers the persisted
 * `rolesJson` and falls back to the legacy single `role` column for rows that
 * predate multi-role support.
 */
export function rolesOf(m: { role: Role; rolesJson?: string | null } | undefined): Role[] {
  if (!m) return [];
  if (m.rolesJson) {
    try {
      const parsed = JSON.parse(m.rolesJson);
      const arr = normalizeRoles(parsed);
      if (arr.length > 0) return arr;
    } catch {
      // fall through to legacy role
    }
  }
  return normalizeRoles(m.role);
}
