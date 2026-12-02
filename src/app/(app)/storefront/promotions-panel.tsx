'use client';

import * as React from 'react';
import { useRouter } from 'next/navigation';
import { format } from 'date-fns';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { FormLabel } from '@/components/ui/label';
import { SelectInput } from '@/components/ui/select';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { Check, Copy, Plus, Tag, Trash2 } from 'lucide-react';
import type { StorefrontCoupon } from '@/lib/types';
import { formatMoney } from '@/lib/utils';
import {
  createStorefrontCoupon,
  deleteStorefrontCoupon,
  toggleStorefrontCoupon,
} from './actions';

export function PromotionsPanel({
  storeId,
  currency,
  coupons,
  canManage,
}: {
  storeId: string;
  currency: string;
  coupons: StorefrontCoupon[];
  canManage: boolean;
}) {
  const router = useRouter();
  const [code, setCode] = React.useState('');
  const [description, setDescription] = React.useState('');
  const [discountType, setDiscountType] = React.useState<'percent' | 'fixed'>('percent');
  const [discountInput, setDiscountInput] = React.useState('10');
  const [minOrderInput, setMinOrderInput] = React.useState('');
  const [maxUsesInput, setMaxUsesInput] = React.useState('');
  const [expiresInput, setExpiresInput] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const [rowBusyId, setRowBusyId] = React.useState<string | null>(null);
  const [copiedId, setCopiedId] = React.useState<string | null>(null);
  const [pendingDelete, setPendingDelete] = React.useState<StorefrontCoupon | null>(null);

  async function onCopyCode(coupon: StorefrontCoupon) {
    try {
      await navigator.clipboard.writeText(coupon.code);
      setCopiedId(coupon.id);
      toast.success(`Copied ${coupon.code}`);
      setTimeout(() => setCopiedId((curr) => (curr === coupon.id ? null : curr)), 2000);
    } catch {
      toast.error('Could not copy promo code');
    }
  }

  async function onCreate(event: React.FormEvent) {
    event.preventDefault();
    if (!canManage) return;
    const rawValue = Number(discountInput);
    if (!Number.isFinite(rawValue) || rawValue <= 0) {
      toast.error('Enter a positive discount value.');
      return;
    }
    const discountValue =
      discountType === 'percent' ? Math.round(rawValue) : Math.round(rawValue * 100);
    const minOrderCents = minOrderInput.trim()
      ? Math.max(0, Math.round(Number(minOrderInput) * 100))
      : 0;
    const maxUses = maxUsesInput.trim()
      ? Math.max(1, Math.round(Number(maxUsesInput)))
      : null;

    setBusy(true);
    const result = await createStorefrontCoupon(storeId, {
      code,
      description,
      discountType,
      discountValue,
      minOrderCents,
      maxUses,
      expiresAt: expiresInput.trim() || null,
    });
    setBusy(false);
    if ('error' in result) {
      toast.error(result.error);
      return;
    }
    toast.success(`Promo code ${code.trim().toUpperCase()} created`);
    setCode('');
    setDescription('');
    setMinOrderInput('');
    setMaxUsesInput('');
    setExpiresInput('');
    router.refresh();
  }

  async function onToggle(coupon: StorefrontCoupon) {
    setRowBusyId(coupon.id);
    const result = await toggleStorefrontCoupon(storeId, coupon.id, coupon.active !== 1);
    setRowBusyId(null);
    if ('error' in result) {
      toast.error(result.error);
      return;
    }
    toast.success(coupon.active === 1 ? `${coupon.code} paused` : `${coupon.code} activated`);
    router.refresh();
  }

  async function confirmDelete() {
    if (!pendingDelete) return;
    const coupon = pendingDelete;
    setRowBusyId(coupon.id);
    const result = await deleteStorefrontCoupon(storeId, coupon.id);
    setRowBusyId(null);
    if ('error' in result) {
      toast.error(result.error);
      return;
    }
    setPendingDelete(null);
    toast.success(`${coupon.code} deleted`);
    router.refresh();
  }

  return (
    <div className="space-y-4">
      {canManage ? (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Create promo code</CardTitle>
            <CardDescription>
              Customers can apply active promo codes inside their cart before checkout.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={onCreate} className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              <div>
                <FormLabel required hint="Letters, numbers, - or _">Code</FormLabel>
                <Input
                  value={code}
                  onChange={(event) => setCode(event.target.value.toUpperCase())}
                  placeholder="WELCOME10"
                  maxLength={32}
                  required
                  className="font-mono uppercase"
                />
              </div>
              <div>
                <FormLabel required>Discount type</FormLabel>
                <SelectInput
                  value={discountType}
                  onValueChange={(value) => setDiscountType(value as 'percent' | 'fixed')}
                  options={[
                    { value: 'percent', label: 'Percentage off (%)' },
                    { value: 'fixed', label: `Fixed amount (${currency})` },
                  ]}
                />
              </div>
              <div>
                <FormLabel required hint={discountType === 'percent' ? '1–95%' : 'Major currency units'}>
                  {discountType === 'percent' ? 'Percent off' : 'Amount off'}
                </FormLabel>
                <Input
                  type="number"
                  min={discountType === 'percent' ? 1 : 0.01}
                  max={discountType === 'percent' ? 95 : undefined}
                  step={discountType === 'percent' ? '1' : '0.01'}
                  value={discountInput}
                  onChange={(event) => setDiscountInput(event.target.value)}
                  required
                />
              </div>
              <div>
                <FormLabel hint="Optional minimum subtotal">Minimum spend ({currency})</FormLabel>
                <Input
                  type="number"
                  min={0}
                  step="0.01"
                  value={minOrderInput}
                  placeholder="0.00"
                  onChange={(event) => setMinOrderInput(event.target.value)}
                />
              </div>
              <div>
                <FormLabel hint="Leave blank for unlimited">Max redemptions</FormLabel>
                <Input
                  type="number"
                  min={1}
                  step="1"
                  value={maxUsesInput}
                  placeholder="Unlimited"
                  onChange={(event) => setMaxUsesInput(event.target.value)}
                />
              </div>
              <div>
                <FormLabel hint="Optional">Expires on</FormLabel>
                <Input
                  type="date"
                  value={expiresInput}
                  onChange={(event) => setExpiresInput(event.target.value)}
                />
              </div>
              <div className="sm:col-span-2 lg:col-span-3">
                <FormLabel hint="Internal note or offer label">Description</FormLabel>
                <div className="flex flex-col gap-3 sm:flex-row">
                  <Input
                    value={description}
                    onChange={(event) => setDescription(event.target.value)}
                    placeholder="e.g. Weekend launch discount"
                    maxLength={160}
                  />
                  <Button type="submit" disabled={busy} className="shrink-0">
                    <Plus className="h-4 w-4" /> {busy ? 'Creating…' : 'Create code'}
                  </Button>
                </div>
              </div>
            </form>
          </CardContent>
        </Card>
      ) : null}

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Promo codes</CardTitle>
          <CardDescription>
            Discounts are validated server-side and recorded against both orders and POS sales.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {coupons.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted-foreground">
              No promo codes created yet.
            </p>
          ) : (
            <ul className="divide-y">
              {coupons.map((coupon) => {
                const expired = coupon.expiresAt ? new Date(coupon.expiresAt).getTime() <= Date.now() : false;
                const exhausted = coupon.maxUses !== null && coupon.usedCount >= coupon.maxUses;
                const valueLabel =
                  coupon.discountType === 'percent'
                    ? `${coupon.discountValue}% off`
                    : `${formatMoney(coupon.discountValue, currency)} off`;
                return (
                  <li key={coupon.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="inline-flex items-center gap-1.5 rounded-md border bg-muted/50 px-2 py-0.5 font-mono text-xs font-semibold">
                          <Tag className="h-3 w-3 text-primary" />
                          {coupon.code}
                        </span>
                        <Badge variant={coupon.active === 1 && !expired && !exhausted ? 'success' : 'muted'}>
                          {expired ? 'Expired' : exhausted ? 'Limit reached' : coupon.active === 1 ? 'Active' : 'Paused'}
                        </Badge>
                        <span className="text-sm font-medium">{valueLabel}</span>
                      </div>
                      <div className="text-xs text-muted-foreground">
                        {coupon.description ? `${coupon.description} · ` : ''}
                        Used {coupon.usedCount}
                        {coupon.maxUses !== null ? ` / ${coupon.maxUses}` : ' times'}
                        {coupon.minOrderCents > 0
                          ? ` · Min spend ${formatMoney(coupon.minOrderCents, currency)}`
                          : ''}
                        {coupon.expiresAt
                          ? ` · Expires ${format(new Date(coupon.expiresAt), 'PP')}`
                          : ''}
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => onCopyCode(coupon)}
                        aria-label={`Copy ${coupon.code}`}
                      >
                        {copiedId === coupon.id ? (
                          <Check className="h-3.5 w-3.5 text-emerald-600" />
                        ) : (
                          <Copy className="h-3.5 w-3.5" />
                        )}
                        {copiedId === coupon.id ? 'Copied' : 'Copy'}
                      </Button>
                      {canManage ? (
                        <>
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            disabled={rowBusyId === coupon.id}
                            onClick={() => onToggle(coupon)}
                          >
                            {coupon.active === 1 ? 'Pause' : 'Activate'}
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            className="text-destructive"
                            disabled={rowBusyId === coupon.id}
                            onClick={() => setPendingDelete(coupon)}
                            aria-label={`Delete ${coupon.code}`}
                          >
                            <Trash2 className="h-4 w-4" />
                          </Button>
                        </>
                      ) : null}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </CardContent>
      </Card>

      <ConfirmDialog
        open={Boolean(pendingDelete)}
        onOpenChange={(open) => {
          if (!open) setPendingDelete(null);
        }}
        title={pendingDelete ? `Delete promo code "${pendingDelete.code}"?` : 'Delete promo code?'}
        description="Past orders and receipts will keep their recorded discount snapshot."
        confirmLabel="Delete code"
        variant="destructive"
        busy={Boolean(pendingDelete && rowBusyId === pendingDelete.id)}
        onConfirm={confirmDelete}
      />
    </div>
  );
}
