import Link from 'next/link';
import { redirect } from 'next/navigation';
import { requireActiveStore, can } from '@/lib/auth/guards';
import { Permission } from '@/lib/rbac';
import { procurementRepo } from '@/lib/db/repositories/procurement.repo';
import { storesRepo } from '@/lib/db/repositories/stores.repo';
import { PageHeader } from '@/components/ui/page-header';
import { Button } from '@/components/ui/button';
import { getCurrencySymbol } from '@/lib/utils';
import { PackagePlus } from 'lucide-react';
import { AddSupplierDialog } from './supplier-dialog';
import { SuppliersClient } from './suppliers-client';

export default async function SuppliersPage() {
  const { storeId, roles } = await requireActiveStore();
  if (!can(roles, Permission.ProcurementRead)) redirect('/dashboard');

  const store = storesRepo.byId(storeId)!;
  const sym = getCurrencySymbol(store.brandJson);
  const suppliers = procurementRepo.listSuppliers(storeId, true);
  const canManage = can(roles, Permission.ProcurementManage);

  return (
    <div>
      <PageHeader
        title="Suppliers"
        description="Search vendors, inspect outstanding balances, and track received stock."
        actions={
          <>
            <Button asChild variant="outline">
              <Link href="/purchases">
                <PackagePlus className="h-4 w-4" /> Purchase orders
              </Link>
            </Button>
            {canManage && <AddSupplierDialog storeId={storeId} />}
          </>
        }
      />

      <SuppliersClient
        storeId={storeId}
        suppliers={suppliers}
        currency={store.currency}
        currencySymbol={sym}
        canManage={canManage}
      />
    </div>
  );
}
