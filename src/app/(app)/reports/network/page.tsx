import Link from 'next/link';
import { redirect } from 'next/navigation';
import { ArrowLeft, Building2 } from 'lucide-react';
import { isRootUser, requireUser } from '@/lib/auth/guards';
import { membershipsRepo } from '@/lib/db/repositories/memberships.repo';
import { multistoreRepo } from '@/lib/db/repositories/multistore.repo';
import { Permission } from '@/lib/rbac';
import { PageHeader } from '@/components/ui/page-header';
import { Button } from '@/components/ui/button';
import { NetworkReportClient } from './network-report-client';

export const dynamic = 'force-dynamic';

export type NetworkPeriod = 'today' | '7d' | 'month' | '30d' | 'custom';

function toDateInput(d: Date): string {
  return d.toISOString().slice(0, 10);
}

function resolveRange(sp: {
  period?: string;
  from?: string;
  to?: string;
}): { period: NetworkPeriod; fromDate: string; toDate: string; fromISO: string; toISO: string; label: string } {
  const now = new Date();
  const todayStart = new Date(now);
  todayStart.setHours(0, 0, 0, 0);
  const tomorrowStart = new Date(todayStart);
  tomorrowStart.setDate(tomorrowStart.getDate() + 1);

  if (
    sp.from &&
    sp.to &&
    /^\d{4}-\d{2}-\d{2}$/.test(sp.from) &&
    /^\d{4}-\d{2}-\d{2}$/.test(sp.to) &&
    sp.from <= sp.to
  ) {
    const start = new Date(`${sp.from}T00:00:00.000Z`);
    const end = new Date(`${sp.to}T00:00:00.000Z`);
    end.setUTCDate(end.getUTCDate() + 1);
    return {
      period: 'custom',
      fromDate: sp.from,
      toDate: sp.to,
      fromISO: start.toISOString(),
      toISO: end.toISOString(),
      label: `${sp.from} to ${sp.to}`,
    };
  }

  const period: NetworkPeriod =
    sp.period === 'today' || sp.period === '7d' || sp.period === 'month' || sp.period === '30d'
      ? sp.period
      : '30d';

  const start = new Date(todayStart);
  let label = 'Last 30 days';
  if (period === 'today') {
    label = 'Today';
  } else if (period === '7d') {
    start.setDate(start.getDate() - 6);
    label = 'Last 7 days';
  } else if (period === 'month') {
    start.setDate(1);
    label = 'This month';
  } else {
    start.setDate(start.getDate() - 29);
  }

  return {
    period,
    fromDate: toDateInput(start),
    toDate: toDateInput(todayStart),
    fromISO: start.toISOString(),
    toISO: tomorrowStart.toISOString(),
    label,
  };
}

export default async function NetworkReportsPage({
  searchParams,
}: {
  searchParams: Promise<{ period?: string; from?: string; to?: string }>;
}) {
  const session = await requireUser();
  const userId = session.userId!;
  const isRoot = await isRootUser(session);
  const memberships = membershipsRepo.forUser(userId);
  const isMultiStore = isRoot || memberships.length > 1;
  if (!isMultiStore) redirect('/reports/profit');

  const permittedStores = new Set([
    ...multistoreRepo.authorizedStoresWithPermission(userId, isRoot, Permission.SalesRead).map((s) => s.id),
    ...multistoreRepo.authorizedStoresWithPermission(userId, isRoot, Permission.ReportsProfit).map((s) => s.id),
    ...multistoreRepo.authorizedStoresWithPermission(userId, isRoot, Permission.FinanceRead).map((s) => s.id),
  ]);
  if (permittedStores.size === 0) redirect('/dashboard');

  const sp = await searchParams;
  const range = resolveRange(sp);
  const report = multistoreRepo.getConsolidatedReport(userId, isRoot, {
    fromISO: range.fromISO,
    toISO: range.toISO,
  });

  return (
    <div className="space-y-5">
      <PageHeader
        title="Consolidated network report"
        description="Cross-branch revenue, refunds, profit, cash position, top SKUs, and cashier performance."
        actions={
          <Button asChild variant="outline">
            <Link href="/stores">
              <ArrowLeft className="h-4 w-4" />
              <Building2 className="h-4 w-4" />
              Stores overview
            </Link>
          </Button>
        }
      />

      <NetworkReportClient
        report={report}
        period={range.period}
        fromDate={range.fromDate}
        toDate={range.toDate}
        periodLabel={range.label}
      />
    </div>
  );
}
