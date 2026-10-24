'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { SelectInput } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { PAYMENT_METHODS, PAYMENT_METHOD_LABEL } from '@/lib/finance-meta';
import { setFinancePaymentMapping } from './actions';

export function PaymentRouting({
  storeId,
  mapping,
  accounts,
  canManage,
}: {
  storeId: string;
  mapping: Record<string, string>;
  accounts: Array<{ id: string; name: string }>;
  canManage: boolean;
}) {
  const router = useRouter();
  const [state, setState] = useState<Record<string, string>>(mapping);
  const [savingMethod, setSavingMethod] = useState<string | null>(null);

  async function change(method: string, accountId: string) {
    const previous = state[method];
    setState((current) => ({ ...current, [method]: accountId }));
    setSavingMethod(method);
    const result = await setFinancePaymentMapping(storeId, method, accountId);
    setSavingMethod(null);
    if ('error' in result) {
      setState((current) => ({ ...current, [method]: previous ?? '' }));
      toast.error(result.error);
      return;
    }
    toast.success(`${PAYMENT_METHOD_LABEL[method as keyof typeof PAYMENT_METHOD_LABEL] ?? method} payments now post to ${accounts.find((a) => a.id === accountId)?.name ?? 'the selected account'}`);
    router.refresh();
  }

  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>Payment method</TableHead>
          <TableHead>Posts to</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {PAYMENT_METHODS.map((method) => {
          const current = state[method.value] || accounts[0]?.id || '';
          return (
            <TableRow key={method.value}>
              <TableCell className="font-medium">{method.label}</TableCell>
              <TableCell>
                {canManage ? (
                  <SelectInput
                    value={current}
                    disabled={savingMethod === method.value}
                    onValueChange={(value) => change(method.value, value)}
                    options={accounts.map((account) => ({ value: account.id, label: account.name }))}
                    className="min-w-[12rem]"
                  />
                ) : (
                  <span className="text-sm text-muted-foreground">
                    {accounts.find((account) => account.id === current)?.name ?? 'Not configured'}
                  </span>
                )}
              </TableCell>
            </TableRow>
          );
        })}
      </TableBody>
    </Table>
  );
}
