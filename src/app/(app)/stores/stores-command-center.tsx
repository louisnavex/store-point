'use client';

import * as React from 'react';
import Link from 'next/link';
import {
  AlertTriangle,
  ArrowLeftRight,
  Boxes,
  ExternalLink,
  Landmark,
  Search,
  ShoppingBag,
  Store,
  TrendingUp,
  Users,
} from 'lucide-react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { formatMoney } from '@/lib/utils';
import { can, Permission, rolesLabel } from '@/lib/rbac';
import type { CurrencyAggregate, StoreOverviewCard } from '@/lib/db/repositories/multistore.repo';
import { SwitchStoreButton } from './switch-store-button';
import { EditStoreDialog } from './edit-store-dialog';

export function StoresCommandCenter({
  activeStoreId,
  isRoot,
  cards,
  currencyTotals,
  totalLowStockAlerts,
  totalPendingOnlineOrders,
  totalActiveProducts,
}: {
  activeStoreId: string | undefined;
  isRoot: boolean;
  cards: StoreOverviewCard[];
  currencyTotals: CurrencyAggregate[];
  totalLowStockAlerts: number;
  totalPendingOnlineOrders: number;
  totalActiveProducts: number;
}) {
  const [query, setQuery] = React.useState('');
  const [filterMode, setFilterMode] = React.useState<'all' | 'alerts' | 'online'>('all');

  const filteredCards = React.useMemo(() => {
    const q = query.trim().toLowerCase();
    return cards.filter((c) => {
      if (filterMode === 'alerts' && !(c.lowStockCount && c.lowStockCount > 0)) return false;
      if (filterMode === 'online' && c.storefrontStatus !== 'live') return false;
      if (!q) return true;
      return (
        c.store.name.toLowerCase().includes(q) ||
        c.store.slug.toLowerCase().includes(q) ||
        c.store.currency.toLowerCase().includes(q)
      );
    });
  }, [cards, query, filterMode]);

  return (
    <div className="space-y-6">
      {/* Network-wide consolidated KPIs */}
      {cards.length > 0 && (
        <div className="space-y-3">
          {currencyTotals.map((agg) => (
            <div
              key={agg.currency}
              className="grid grid-cols-2 gap-3 sm:grid-cols-4"
            >
              <Card>
                <CardContent className="p-4">
                  <div className="text-xs text-muted-foreground">
                    Today&apos;s sales · {agg.currency} ({agg.storeCount} store{agg.storeCount === 1 ? '' : 's'})
                  </div>
                  <div className="mt-1.5 text-xl font-semibold tabular-nums sm:text-2xl">
                    {formatMoney(agg.todaySalesCents, agg.currency, agg.currencySymbol)}
                  </div>
                  <div className="mt-1 text-xs tabular-nums text-muted-foreground">
                    {agg.todaySalesCount} transaction{agg.todaySalesCount === 1 ? '' : 's'}
                  </div>
                </CardContent>
              </Card>

              <Card>
                <CardContent className="p-4">
                  <div className="text-xs text-muted-foreground">
                    {agg.todayProfitCents !== null ? `Today's profit · ${agg.currency}` : 'Active catalog'}
                  </div>
                  <div className="mt-1.5 text-xl font-semibold tabular-nums sm:text-2xl">
                    {agg.todayProfitCents !== null
                      ? formatMoney(agg.todayProfitCents, agg.currency, agg.currencySymbol)
                      : totalActiveProducts}
                  </div>
                  <div className="mt-1 text-xs tabular-nums text-muted-foreground">
                    {agg.todayProfitCents !== null
                      ? `${totalActiveProducts} active SKUs across branches`
                      : 'across accessible stores'}
                  </div>
                </CardContent>
              </Card>

              <Card>
                <CardContent className="p-4">
                  <div className="text-xs text-muted-foreground">
                    {agg.cashBalanceCents !== null ? `Cash across branches · ${agg.currency}` : 'Low-stock alerts'}
                  </div>
                  <div className="mt-1.5 text-xl font-semibold tabular-nums sm:text-2xl">
                    {agg.cashBalanceCents !== null
                      ? formatMoney(agg.cashBalanceCents, agg.currency, agg.currencySymbol)
                      : totalLowStockAlerts}
                  </div>
                  <div className="mt-1 text-xs tabular-nums text-muted-foreground">
                    {agg.cashBalanceCents !== null
                      ? `${totalLowStockAlerts} low-stock SKU${totalLowStockAlerts === 1 ? '' : 's'}`
                      : 'items at or below threshold'}
                  </div>
                </CardContent>
              </Card>

              <Card>
                <CardContent className="p-4">
                  <div className="text-xs text-muted-foreground">Online orders &amp; alerts</div>
                  <div className="mt-1.5 text-xl font-semibold tabular-nums sm:text-2xl">
                    {totalPendingOnlineOrders}
                  </div>
                  <div className="mt-1 text-xs tabular-nums text-muted-foreground">
                    pending online · {totalLowStockAlerts} low stock
                  </div>
                </CardContent>
              </Card>
            </div>
          ))}
        </div>
      )}

      {/* Search and filter bar */}
      {cards.length > 1 && (
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="relative flex-1 sm:max-w-sm">
            <Search className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-muted-foreground" />
            <Input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Filter stores by name, slug, or currency…"
              className="pl-9"
            />
          </div>
          <div className="inline-flex w-full rounded-lg border bg-muted/50 p-1 sm:w-auto">
            <button
              type="button"
              onClick={() => setFilterMode('all')}
              className={`flex-1 whitespace-nowrap rounded-md px-3 py-1.5 text-xs font-medium transition-colors sm:flex-initial ${
                filterMode === 'all' ? 'bg-background text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              All ({cards.length})
            </button>
            <button
              type="button"
              onClick={() => setFilterMode('alerts')}
              className={`flex-1 whitespace-nowrap rounded-md px-3 py-1.5 text-xs font-medium transition-colors sm:flex-initial ${
                filterMode === 'alerts' ? 'bg-background text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              Low stock ({cards.filter((c) => (c.lowStockCount ?? 0) > 0).length})
            </button>
            <button
              type="button"
              onClick={() => setFilterMode('online')}
              className={`flex-1 whitespace-nowrap rounded-md px-3 py-1.5 text-xs font-medium transition-colors sm:flex-initial ${
                filterMode === 'online' ? 'bg-background text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              Live online ({cards.filter((c) => c.storefrontStatus === 'live').length})
            </button>
          </div>
        </div>
      )}

      {/* Store cards */}
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {filteredCards.length === 0 ? (
          <Card className="md:col-span-2 xl:col-span-3">
            <CardContent className="py-10 text-center text-sm text-muted-foreground">
              {cards.length === 0
                ? isRoot
                  ? 'You do not have any stores yet. Click "New store" above to create one.'
                  : 'You are not assigned to any stores yet. Ask your administrator to invite you.'
                : 'No stores match your current search or filter.'}
            </CardContent>
          </Card>
        ) : (
          filteredCards.map((item) => {
            const { store, brand, roles } = item;
            const active = store.id === activeStoreId;
            const sym = brand.currencySymbol;
            const canEditStore = isRoot || can(roles, Permission.StoreBrand);

            return (
              <Card
                key={store.id}
                className={active ? 'border-primary/70 ring-1 ring-primary/20' : ''}
              >
                <CardHeader className="pb-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-3">
                      {brand.logoDataUrl ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={brand.logoDataUrl}
                          alt={store.name}
                          className="h-10 w-10 shrink-0 rounded-md border object-cover"
                        />
                      ) : (
                        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md bg-primary/15 text-primary">
                          <Store className="h-5 w-5" />
                        </div>
                      )}
                      <div className="min-w-0">
                        <CardTitle className="truncate text-base">{store.name}</CardTitle>
                        <CardDescription className="truncate text-xs">
                          /{store.slug} · {store.currency} · {rolesLabel(roles)}
                        </CardDescription>
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                      {active && (
                        <span className="text-xs font-semibold text-primary">Active</span>
                      )}
                      {canEditStore && (
                        <EditStoreDialog
                          storeId={store.id}
                          initialName={store.name}
                          initialCurrency={store.currency}
                          initialCurrencySymbol={brand.currencySymbol ?? ''}
                          initialTagline={brand.tagline ?? ''}
                        />
                      )}
                    </div>
                  </div>
                  {brand.tagline && (
                    <p className="pt-1 text-xs italic text-muted-foreground">{brand.tagline}</p>
                  )}
                </CardHeader>
                <CardContent className="space-y-4">
                  {/* Live per-store KPI grid */}
                  <div className="grid grid-cols-2 gap-x-4 gap-y-2.5 border-y py-3 text-xs">
                    {item.todaySalesCents !== null && (
                      <div>
                        <div className="text-muted-foreground">Today&apos;s sales</div>
                        <div className="mt-0.5 flex items-center gap-1.5 text-sm font-semibold tabular-nums">
                          <TrendingUp className="h-3.5 w-3.5 text-muted-foreground" />
                          {formatMoney(item.todaySalesCents, store.currency, sym)}
                        </div>
                        <div className="tabular-nums text-[11px] text-muted-foreground">
                          {item.todaySalesCount} order{item.todaySalesCount === 1 ? '' : 's'}
                        </div>
                      </div>
                    )}

                    {item.cashBalanceCents !== null && (
                      <div>
                        <div className="text-muted-foreground">Cash on hand</div>
                        <div className="mt-0.5 flex items-center gap-1.5 text-sm font-semibold tabular-nums">
                          <Landmark className="h-3.5 w-3.5 text-muted-foreground" />
                          {formatMoney(item.cashBalanceCents, store.currency, sym)}
                        </div>
                        {item.todayProfitCents !== null && (
                          <div className="tabular-nums text-[11px] text-muted-foreground">
                            Profit today {formatMoney(item.todayProfitCents, store.currency, sym)}
                          </div>
                        )}
                      </div>
                    )}

                    {item.activeProductsCount !== null && (
                      <div>
                        <div className="text-muted-foreground">Inventory</div>
                        <div className="mt-0.5 flex items-center gap-1.5 text-sm font-semibold tabular-nums">
                          <Boxes className="h-3.5 w-3.5 text-muted-foreground" />
                          {item.activeProductsCount} active
                        </div>
                        <div
                          className={`mt-0.5 flex items-center gap-1 tabular-nums text-[11px] ${
                            (item.lowStockCount ?? 0) > 0 ? 'font-medium text-amber-600' : 'text-muted-foreground'
                          }`}
                        >
                          {(item.lowStockCount ?? 0) > 0 && <AlertTriangle className="h-3 w-3" />}
                          {item.lowStockCount} low stock
                        </div>
                      </div>
                    )}

                    <div>
                      <div className="text-muted-foreground">Operations</div>
                      <div className="mt-0.5 flex items-center gap-1.5 text-sm font-semibold tabular-nums">
                        {item.staffCount !== null ? (
                          <>
                            <Users className="h-3.5 w-3.5 text-muted-foreground" />
                            {item.staffCount} staff
                          </>
                        ) : (
                          <>
                            <ArrowLeftRight className="h-3.5 w-3.5 text-muted-foreground" />
                            {item.recentTransfersCount} transfers (7d)
                          </>
                        )}
                      </div>
                      {item.storefrontStatus !== null ? (
                        <div className="mt-0.5 flex items-center gap-1 tabular-nums text-[11px] text-muted-foreground">
                          <ShoppingBag className="h-3 w-3" />
                          Storefront {item.storefrontStatus}
                          {item.pendingOnlineOrders ? ` · ${item.pendingOnlineOrders} pending` : ''}
                        </div>
                      ) : (
                        <div className="mt-0.5 tabular-nums text-[11px] text-muted-foreground">
                          {item.recentTransfersCount} transfer{item.recentTransfersCount === 1 ? '' : 's'} (7d)
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Quick actions */}
                  <div className="flex flex-wrap items-center gap-2">
                    {active ? (
                      <Button asChild variant="secondary" size="sm" className="flex-1">
                        <Link href="/dashboard">Open dashboard</Link>
                      </Button>
                    ) : (
                      <SwitchStoreButton
                        storeId={store.id}
                        label="Switch to store"
                        className="flex-1"
                      />
                    )}
                    {item.storefrontStatus === 'live' && item.storefrontSlug && (
                      <Button asChild variant="outline" size="sm">
                        <Link href={`/s/${item.storefrontSlug}`} target="_blank" rel="noreferrer">
                          <ExternalLink className="h-3.5 w-3.5" /> Shop
                        </Link>
                      </Button>
                    )}
                  </div>
                </CardContent>
              </Card>
            );
          })
        )}
      </div>
    </div>
  );
}
