'use client';
import * as React from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import type { Role } from '@/lib/types';
import { RoleMultiSelect } from './role-multi-select';
import { setRoles, suspendMembership, reactivateMembership, removeMembership } from './actions';

export function MembershipRow({
  membershipId,
  initialRoles,
  availableRoles,
  disabled,
}: {
  membershipId: string;
  initialRoles: Role[];
  availableRoles: Role[];
  disabled?: boolean;
}) {
  const router = useRouter();
  const [roles, setRolesState] = React.useState<Role[]>(initialRoles);
  const [busy, setBusy] = React.useState(false);

  async function update(next: Role[]) {
    setBusy(true);
    const r = await setRoles(membershipId, next);
    setBusy(false);
    if (r?.error) {
      toast.error(r.error);
      return;
    }
    setRolesState(next);
    toast.success('Roles updated');
    router.refresh();
  }

  return (
    <RoleMultiSelect
      value={roles}
      onChange={update}
      options={availableRoles}
      disabled={disabled || busy}
    />
  );
}

export function MembershipRowActions({
  membershipId,
  active,
  self,
}: {
  membershipId: string;
  active: boolean;
  self: boolean;
}) {
  const router = useRouter();
  const [confirmRemove, setConfirmRemove] = React.useState(false);
  const [busy, setBusy] = React.useState(false);

  async function suspend() {
    setBusy(true);
    const r = await suspendMembership(membershipId);
    setBusy(false);
    if (r?.error) return toast.error(r.error);
    toast.success('Suspended');
    router.refresh();
  }

  async function reactivate() {
    setBusy(true);
    const r = await reactivateMembership(membershipId);
    setBusy(false);
    if (r?.error) return toast.error(r.error);
    toast.success('Reactivated');
    router.refresh();
  }

  async function remove() {
    setBusy(true);
    const r = await removeMembership(membershipId);
    setBusy(false);
    if (r?.error) return toast.error(r.error);
    setConfirmRemove(false);
    toast.success('Removed');
    router.refresh();
  }

  if (self) return <span className="text-xs text-muted-foreground">— can&apos;t modify yourself —</span>;

  if (confirmRemove) {
    return (
      <div className="flex flex-wrap items-center justify-end gap-1.5">
        <Button size="sm" variant="destructive" disabled={busy} onClick={remove} className="h-9 md:h-8">
          {busy ? 'Removing…' : 'Confirm remove'}
        </Button>
        <Button size="sm" variant="ghost" disabled={busy} onClick={() => setConfirmRemove(false)} className="h-9 md:h-8">
          Cancel
        </Button>
      </div>
    );
  }

  return (
    <div className="flex justify-end gap-1">
      {active ? (
        <Button size="sm" variant="ghost" disabled={busy} onClick={suspend} className="h-9 md:h-8">
          Suspend
        </Button>
      ) : (
        <Button size="sm" variant="ghost" disabled={busy} onClick={reactivate} className="h-9 md:h-8">
          Reactivate
        </Button>
      )}
      <Button
        size="sm"
        variant="ghost"
        disabled={busy}
        className="h-9 text-destructive md:h-8"
        onClick={() => setConfirmRemove(true)}
      >
        Remove
      </Button>
    </div>
  );
}
