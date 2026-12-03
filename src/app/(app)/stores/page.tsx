import Link from 'next/link';
import { redirect } from 'next/navigation';
import { ArrowLeftRight, BarChart3 } from 'lucide-react';
import { isRootUser, requireUser } from '@/lib/auth/guards';
import { membershipsRepo } from '@/lib/db/repositories/memberships.repo';
import { multistoreRepo } from '@/lib/db/repositories/multistore.repo';
import { Permission } from '@/lib/rbac';
import { PageHeader } from '@/components/ui/page-header';
import { Button } from '@/components/ui/button';
import { AddStoreDialog } from './add-store-dialog';
import { StoresCommandCenter } from './stores-command-center';

export default async function StoresPage() {
  const session = await requireUser();
  const userId = session.userId!;
  const memberships = membershipsRepo.forUser(userId);
  const isRoot = await isRootUser(session);

  // Single-store non-root users have nothing to switch — redirect to dashboard.
  if (!isRoot && memberships.length === 1) redirect('/dashboard');

  const overview = multistoreRepo.getOverview(userId, isRoot);
  const canTransfer =
    multistoreRepo.authorizedStoresWithPermission(userId, isRoot, Permission.StockAdjust).length > 1;
  const canViewNetworkReport =
    multistoreRepo.authorizedStoresWithPermission(userId, isRoot, Permission.SalesRead).length > 0 ||
    multistoreRepo.authorizedStoresWithPermission(userId, isRoot, Permission.ReportsProfit).length > 0 ||
    multistoreRepo.authorizedStoresWithPermission(userId, isRoot, Permission.FinanceRead).length > 0;

  return (
    <div>
      <PageHeader
        title="Stores & network overview"
        description={
          isRoot
            ? 'Consolidated live performance, inventory health, and branch switching across every store.'
            : 'Live performance across the branches you belong to. Switch stores or rebalance inventory.'
        }
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {canViewNetworkReport && (
              <Button asChild variant="outline">
                <Link href="/reports/network">
                  <BarChart3 className="h-4 w-4" /> Network report
                </Link>
              </Button>
            )}
            {canTransfer && (
              <Button asChild variant="outline">
                <Link href="/transfers">
                  <ArrowLeftRight className="h-4 w-4" /> Transfers &amp; sync
                </Link>
              </Button>
            )}
            {isRoot ? <AddStoreDialog /> : null}
          </div>
        }
      />

      <StoresCommandCenter
        activeStoreId={session.activeStoreId}
        isRoot={isRoot}
        cards={overview.cards}
        currencyTotals={overview.currencyTotals}
        totalLowStockAlerts={overview.totalLowStockAlerts}
        totalPendingOnlineOrders={overview.totalPendingOnlineOrders}
        totalActiveProducts={overview.totalActiveProducts}
      />
    </div>
  );
}
