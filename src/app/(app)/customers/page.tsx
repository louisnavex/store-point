import { redirect } from 'next/navigation';
import { requireActiveStore, can } from '@/lib/auth/guards';
import { Permission } from '@/lib/rbac';
import { customersRepo } from '@/lib/db/repositories/customers.repo';
import { storesRepo } from '@/lib/db/repositories/stores.repo';
import { PageHeader } from '@/components/ui/page-header';
import { getCurrencySymbol } from '@/lib/utils';
import { AddCustomerDialog } from './add-customer-dialog';
import { CustomersClient } from './customers-client';

export default async function CustomersPage() {
  const { storeId, roles } = await requireActiveStore();
  if (!can(roles, Permission.CustomersRead)) redirect('/dashboard');

  const store = storesRepo.byId(storeId)!;
  const sym = getCurrencySymbol(store.brandJson);
  const customers = customersRepo.listWithStats(storeId);
  const recentSales = customersRepo.recentSalesByCustomer(storeId);
  const canAdd = can(roles, Permission.CustomersWrite);

  return (
    <div>
      <PageHeader
        title="Customers"
        description="Search customer profiles, inspect purchase history, and manage contact notes."
        actions={canAdd ? <AddCustomerDialog /> : undefined}
      />

      <CustomersClient
        customers={customers}
        recentSales={recentSales}
        currency={store.currency}
        currencySymbol={sym}
        canWrite={canAdd}
      />
    </div>
  );
}
