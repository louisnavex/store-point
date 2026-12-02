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
};
