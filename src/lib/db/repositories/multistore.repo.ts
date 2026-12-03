// Multistore network overview repository.
// Computes per-store KPIs strictly filtered to the stores and permissions
// held by the authenticated user.
import { getDB } from '../sqlite';
import { can, Permission, rolesOf, type PermissionKey } from '../../rbac';
import { storesRepo, parseBrand } from './stores.repo';
import { membershipsRepo } from './memberships.repo';
import { salesRepo } from './sales.repo';
import { financeRepo } from './finance.repo';
import type { Brand, Role, Store, StorefrontStatus } from '../../types';

export interface StoreOverviewCard {
  store: Store;
  brand: Brand;
  roles: Role[];
  todaySalesCents: number | null;
  todaySalesCount: number | null;
  todayProfitCents: number | null;
  activeProductsCount: number | null;
  lowStockCount: number | null;
  staffCount: number | null;
  cashBalanceCents: number | null;
  pendingOnlineOrders: number | null;
  storefrontStatus: StorefrontStatus | null;
  storefrontSlug: string | null;
  recentTransfersCount: number;
}

export interface CurrencyAggregate {
  currency: string;
  currencySymbol?: string;
  storeCount: number;
  todaySalesCents: number;
  todaySalesCount: number;
  todayProfitCents: number | null;
  cashBalanceCents: number | null;
}

export interface MultistoreOverview {
  cards: StoreOverviewCard[];
  currencyTotals: CurrencyAggregate[];
  totalLowStockAlerts: number;
  totalPendingOnlineOrders: number;
  totalActiveProducts: number;
}

export interface AuthorizedStoreOption {
  id: string;
  name: string;
  slug: string;
  currency: string;
  roles: Role[];
}

export const multistoreRepo = {
  /** Return every active store where the user holds at least the given permission (or root). */
  authorizedStoresWithPermission(
    userId: string,
    isRoot: boolean,
    perm?: PermissionKey,
  ): AuthorizedStoreOption[] {
    if (isRoot) {
      return storesRepo.list().map((s) => ({
        id: s.id,
        name: s.name,
        slug: s.slug,
        currency: s.currency,
        roles: ['ROOT_ADMIN' as Role],
      }));
    }
    const memberships = membershipsRepo.forUser(userId);
    const out: AuthorizedStoreOption[] = [];
    for (const m of memberships) {
      const roles = rolesOf(m);
      if (perm && !can(roles, perm)) continue;
      const store = storesRepo.byId(m.storeId);
      if (!store) continue;
      out.push({
        id: store.id,
        name: store.name,
        slug: store.slug,
        currency: store.currency,
        roles,
      });
    }
    return out;
  },

  /** Cross-store performance & operational health overview scoped to the user's memberships. */
  getOverview(userId: string, isRoot: boolean): MultistoreOverview {
    const db = getDB();
    const today = new Date();
    const sevenDaysAgo = new Date(Date.now() - 7 * 86400_000).toISOString();
    const memberships = isRoot ? [] : membershipsRepo.forUser(userId);
    const stores = isRoot
      ? storesRepo.list()
      : memberships
          .map((m) => storesRepo.byId(m.storeId))
          .filter((s): s is Store => !!s);

    const cards: StoreOverviewCard[] = [];
    const currencyMap = new Map<string, CurrencyAggregate>();
    let totalLowStockAlerts = 0;
    let totalPendingOnlineOrders = 0;
    let totalActiveProducts = 0;

    for (const store of stores) {
      const roles: Role[] = isRoot
        ? ['ROOT_ADMIN']
        : rolesOf(memberships.find((m) => m.storeId === store.id));
      const brand = parseBrand(store.brandJson);

      const canSales = can(roles, Permission.SalesRead);
      const canProfit = can(roles, Permission.ReportsProfit);
      const canProducts = can(roles, Permission.ProductsRead);
      const canStaff = isRoot || can(roles, Permission.UsersManage);
      const canFinance = can(roles, Permission.FinanceRead);
      const canStorefront = can(roles, Permission.StorefrontRead);

      const salesSummary = canSales ? salesRepo.dailySummary(store.id, today) : null;
      const profitSummary = canProfit ? salesRepo.todaysProfit(store.id) : null;

      let activeProductsCount: number | null = null;
      let lowStockCount: number | null = null;
      if (canProducts) {
        const prodRow = db
          .prepare<[string], { activeCnt: number; lowCnt: number }>(
            `SELECT
               COALESCE(SUM(CASE WHEN active = 1 THEN 1 ELSE 0 END), 0) AS activeCnt,
               COALESCE(SUM(CASE WHEN active = 1 AND trackStock = 1 AND stockQty <= lowStockThreshold THEN 1 ELSE 0 END), 0) AS lowCnt
             FROM products
             WHERE storeId = ? AND deletedAt IS NULL`,
          )
          .get(store.id);
        activeProductsCount = Number(prodRow?.activeCnt ?? 0);
        lowStockCount = Number(prodRow?.lowCnt ?? 0);
        totalActiveProducts += activeProductsCount;
        totalLowStockAlerts += lowStockCount;
      }

      let staffCount: number | null = null;
      if (canStaff) {
        const staffRow = db
          .prepare<[string], { cnt: number }>(
            `SELECT COUNT(*) AS cnt
             FROM memberships m
             JOIN users u ON u.id = m.userId AND u.deletedAt IS NULL
             WHERE m.storeId = ? AND m.active = 1 AND m.deletedAt IS NULL`,
          )
          .get(store.id);
        staffCount = Number(staffRow?.cnt ?? 0);
      }

      let cashBalanceCents: number | null = null;
      if (canFinance) {
        cashBalanceCents = financeRepo.summary(store.id).cashCents;
      }

      let pendingOnlineOrders: number | null = null;
      let storefrontStatus: StorefrontStatus | null = null;
      let storefrontSlug: string | null = null;
      if (canStorefront) {
        const sf = db
          .prepare<[string], { id: string; slug: string; status: StorefrontStatus }>(
            'SELECT id, slug, status FROM storefronts WHERE storeId = ? LIMIT 1',
          )
          .get(store.id);
        if (sf) {
          storefrontStatus = sf.status;
          storefrontSlug = sf.slug;
          const ordRow = db
            .prepare<[string], { cnt: number }>(
              `SELECT COUNT(*) AS cnt FROM storefront_orders
               WHERE storeId = ? AND (status = 'pending' OR (status = 'paid' AND fulfilledAt IS NULL))`,
            )
            .get(store.id);
          pendingOnlineOrders = Number(ordRow?.cnt ?? 0);
          totalPendingOnlineOrders += pendingOnlineOrders;
        } else {
          pendingOnlineOrders = 0;
        }
      }

      const trRow = db
        .prepare<[string, string, string], { cnt: number }>(
          `SELECT COUNT(*) AS cnt FROM stock_transfers
           WHERE (fromStoreId = ? OR toStoreId = ?) AND createdAt >= ?`,
        )
        .get(store.id, store.id, sevenDaysAgo);

      cards.push({
        store,
        brand,
        roles,
        todaySalesCents: salesSummary ? salesSummary.totalCents : null,
        todaySalesCount: salesSummary ? salesSummary.count : null,
        todayProfitCents: profitSummary ? profitSummary.profitCents : null,
        activeProductsCount,
        lowStockCount,
        staffCount,
        cashBalanceCents,
        pendingOnlineOrders,
        storefrontStatus,
        storefrontSlug,
        recentTransfersCount: Number(trRow?.cnt ?? 0),
      });

      if (canSales || canFinance || canProfit) {
        const existing = currencyMap.get(store.currency) ?? {
          currency: store.currency,
          currencySymbol: brand.currencySymbol,
          storeCount: 0,
          todaySalesCents: 0,
          todaySalesCount: 0,
          todayProfitCents: canProfit ? 0 : null,
          cashBalanceCents: canFinance ? 0 : null,
        };
        existing.storeCount += 1;
        if (!existing.currencySymbol && brand.currencySymbol) {
          existing.currencySymbol = brand.currencySymbol;
        }
        if (salesSummary) {
          existing.todaySalesCents += salesSummary.totalCents;
          existing.todaySalesCount += salesSummary.count;
        }
        if (profitSummary && existing.todayProfitCents !== null) {
          existing.todayProfitCents += profitSummary.profitCents;
        } else if (!profitSummary) {
          existing.todayProfitCents = null;
        }
        if (cashBalanceCents !== null && existing.cashBalanceCents !== null) {
          existing.cashBalanceCents += cashBalanceCents;
        } else if (cashBalanceCents === null) {
          existing.cashBalanceCents = null;
        }
        currencyMap.set(store.currency, existing);
      }
    }

    return {
      cards,
      currencyTotals: Array.from(currencyMap.values()),
      totalLowStockAlerts,
      totalPendingOnlineOrders,
      totalActiveProducts,
    };
  },

  /**
   * Consolidated financial & operational performance report across all stores
   * the user is authorized to inspect for a given ISO half-open [fromISO, toISO) range.
   */
  getConsolidatedReport(
    userId: string,
    isRoot: boolean,
    range: { fromISO: string; toISO: string },
  ): ConsolidatedNetworkReport {
    const db = getDB();
    const memberships = isRoot ? [] : membershipsRepo.forUser(userId);
    const stores = isRoot
      ? storesRepo.list()
      : memberships
          .map((m) => storesRepo.byId(m.storeId))
          .filter((s): s is Store => !!s);

    const branchRows: ConsolidatedBranchReportRow[] = [];
    const currencyMap = new Map<string, ConsolidatedCurrencyTotal>();
    const skuAggMap = new Map<string, ConsolidatedTopProduct>();
    const cashierAggMap = new Map<string, ConsolidatedCashierRow>();

    for (const store of stores) {
      const roles: Role[] = isRoot
        ? ['ROOT_ADMIN']
        : rolesOf(memberships.find((m) => m.storeId === store.id));
      const brand = parseBrand(store.brandJson);
      const canSales = can(roles, Permission.SalesRead);
      const canProfit = can(roles, Permission.ReportsProfit);
      const canFinance = can(roles, Permission.FinanceRead);
      const canProducts = can(roles, Permission.ProductsRead);

      if (!canSales && !canProfit && !canFinance) continue;

      let salesCount = 0;
      let itemsSold = 0;
      let grossSalesCents = 0;
      let refundsCents = 0;
      let netSalesCents = 0;

      if (canSales) {
        const salesRow = db
          .prepare<[string, string, string], { cnt: number; gross: number }>(
            `SELECT COUNT(*) AS cnt, COALESCE(SUM(totalCents), 0) AS gross
             FROM sales
             WHERE storeId=? AND deletedAt IS NULL
               AND createdAt >= ? AND createdAt < ?
               AND status IN ('completed','partial_refund')`,
          )
          .get(store.id, range.fromISO, range.toISO);

        const itemsRow = db
          .prepare<[string, string, string], { qty: number }>(
            `SELECT COALESCE(SUM(si.qty), 0) AS qty
             FROM sale_items si
             JOIN sales s ON s.id = si.saleId
             WHERE s.storeId=? AND s.deletedAt IS NULL
               AND s.createdAt >= ? AND s.createdAt < ?
               AND s.status IN ('completed','partial_refund')`,
          )
          .get(store.id, range.fromISO, range.toISO);

        const refundRow = db
          .prepare<[string, string, string], { total: number }>(
            `SELECT COALESCE(SUM(r.totalRefundCents), 0) AS total
             FROM refunds r
             JOIN sales s ON s.id = r.saleId
             WHERE r.storeId=? AND s.deletedAt IS NULL
               AND r.createdAt >= ? AND r.createdAt < ?`,
          )
          .get(store.id, range.fromISO, range.toISO);

        salesCount = Number(salesRow?.cnt ?? 0);
        grossSalesCents = Number(salesRow?.gross ?? 0);
        itemsSold = Number(itemsRow?.qty ?? 0);
        refundsCents = Number(refundRow?.total ?? 0);
        netSalesCents = grossSalesCents - refundsCents;

        const topItems = db
          .prepare<
            [string, string, string],
            { sku: string; name: string; qty: number; rev: number }
          >(
            `SELECT si.productSku AS sku, si.productName AS name,
                    COALESCE(SUM(si.qty), 0) AS qty,
                    COALESCE(SUM(si.lineTotalCents), 0) AS rev
             FROM sale_items si
             JOIN sales s ON s.id = si.saleId
             WHERE s.storeId=? AND s.deletedAt IS NULL
               AND s.createdAt >= ? AND s.createdAt < ?
               AND s.status IN ('completed','partial_refund')
             GROUP BY si.productSku`,
          )
          .all(store.id, range.fromISO, range.toISO);

        for (const it of topItems) {
          const key = `${store.currency}::${it.sku.toLowerCase()}`;
          const prev = skuAggMap.get(key) ?? {
            sku: it.sku,
            name: it.name,
            currency: store.currency,
            currencySymbol: brand.currencySymbol,
            qtySold: 0,
            revenueCents: 0,
            storeNames: [],
          };
          prev.qtySold += Number(it.qty);
          prev.revenueCents += Number(it.rev);
          if (!prev.storeNames.includes(store.name)) prev.storeNames.push(store.name);
          skuAggMap.set(key, prev);
        }

        const cashierRows = db
          .prepare<
            [string, string, string],
            { cashierId: string; cashierName: string; cnt: number; gross: number }
          >(
            `SELECT s.cashierId AS cashierId,
                    COALESCE(u.name, 'Staff') AS cashierName,
                    COUNT(*) AS cnt,
                    COALESCE(SUM(s.totalCents), 0) AS gross
             FROM sales s
             LEFT JOIN users u ON u.id = s.cashierId
             WHERE s.storeId=? AND s.deletedAt IS NULL
               AND s.createdAt >= ? AND s.createdAt < ?
               AND s.status IN ('completed','partial_refund')
             GROUP BY s.cashierId`,
          )
          .all(store.id, range.fromISO, range.toISO);

        for (const cr of cashierRows) {
          const key = `${store.id}::${cr.cashierId}`;
          cashierAggMap.set(key, {
            cashierId: cr.cashierId,
            cashierName: cr.cashierName,
            storeId: store.id,
            storeName: store.name,
            currency: store.currency,
            currencySymbol: brand.currencySymbol,
            salesCount: Number(cr.cnt),
            grossSalesCents: Number(cr.gross),
          });
        }
      }

      let profitCents: number | null = null;
      if (canProfit) {
        const profit = salesRepo.profitSummary(store.id, range.fromISO, range.toISO);
        profitCents = profit.profitCents - refundsCents;
      }

      const cashBalanceCents = canFinance ? financeRepo.summary(store.id).cashCents : null;

      let lowStockCount: number | null = null;
      if (canProducts) {
        const low = db
          .prepare<[string], { cnt: number }>(
            `SELECT COUNT(*) AS cnt FROM products
             WHERE storeId=? AND deletedAt IS NULL AND active=1 AND trackStock=1 AND stockQty <= lowStockThreshold`,
          )
          .get(store.id);
        lowStockCount = Number(low?.cnt ?? 0);
      }

      branchRows.push({
        storeId: store.id,
        storeName: store.name,
        storeSlug: store.slug,
        currency: store.currency,
        currencySymbol: brand.currencySymbol,
        salesCount,
        itemsSold,
        grossSalesCents,
        refundsCents,
        netSalesCents,
        profitCents,
        cashBalanceCents,
        lowStockCount,
      });

      const curAgg = currencyMap.get(store.currency) ?? {
        currency: store.currency,
        currencySymbol: brand.currencySymbol,
        storeCount: 0,
        salesCount: 0,
        grossSalesCents: 0,
        refundsCents: 0,
        netSalesCents: 0,
        profitCents: canProfit ? 0 : null,
        cashBalanceCents: canFinance ? 0 : null,
      };
      curAgg.storeCount += 1;
      if (!curAgg.currencySymbol && brand.currencySymbol) {
        curAgg.currencySymbol = brand.currencySymbol;
      }
      curAgg.salesCount += salesCount;
      curAgg.grossSalesCents += grossSalesCents;
      curAgg.refundsCents += refundsCents;
      curAgg.netSalesCents += netSalesCents;
      if (profitCents !== null && curAgg.profitCents !== null) {
        curAgg.profitCents += profitCents;
      } else if (profitCents === null) {
        curAgg.profitCents = null;
      }
      if (cashBalanceCents !== null && curAgg.cashBalanceCents !== null) {
        curAgg.cashBalanceCents += cashBalanceCents;
      } else if (cashBalanceCents === null) {
        curAgg.cashBalanceCents = null;
      }
      currencyMap.set(store.currency, curAgg);
    }

    return {
      fromISO: range.fromISO,
      toISO: range.toISO,
      currencyTotals: Array.from(currencyMap.values()),
      branchRows: branchRows.sort((a, b) => b.netSalesCents - a.netSalesCents),
      topProducts: Array.from(skuAggMap.values())
        .sort((a, b) => b.revenueCents - a.revenueCents)
        .slice(0, 12),
      cashierRows: Array.from(cashierAggMap.values())
        .sort((a, b) => b.grossSalesCents - a.grossSalesCents)
        .slice(0, 20),
    };
  },
};

export interface ConsolidatedBranchReportRow {
  storeId: string;
  storeName: string;
  storeSlug: string;
  currency: string;
  currencySymbol?: string;
  salesCount: number;
  itemsSold: number;
  grossSalesCents: number;
  refundsCents: number;
  netSalesCents: number;
  profitCents: number | null;
  cashBalanceCents: number | null;
  lowStockCount: number | null;
}

export interface ConsolidatedCurrencyTotal {
  currency: string;
  currencySymbol?: string;
  storeCount: number;
  salesCount: number;
  grossSalesCents: number;
  refundsCents: number;
  netSalesCents: number;
  profitCents: number | null;
  cashBalanceCents: number | null;
}

export interface ConsolidatedTopProduct {
  sku: string;
  name: string;
  currency: string;
  currencySymbol?: string;
  qtySold: number;
  revenueCents: number;
  storeNames: string[];
}

export interface ConsolidatedCashierRow {
  cashierId: string;
  cashierName: string;
  storeId: string;
  storeName: string;
  currency: string;
  currencySymbol?: string;
  salesCount: number;
  grossSalesCents: number;
}

export interface ConsolidatedNetworkReport {
  fromISO: string;
  toISO: string;
  currencyTotals: ConsolidatedCurrencyTotal[];
  branchRows: ConsolidatedBranchReportRow[];
  topProducts: ConsolidatedTopProduct[];
  cashierRows: ConsolidatedCashierRow[];
}
