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
  async function suspend() {
    const r = await suspendMembership(membershipId);
    if (r?.error) return toast.error(r.error);
    toast.success('Suspended');
    router.refresh();
  }
  async function reactivate() {
    const r = await reactivateMembership(membershipId);
    if (r?.error) return toast.error(r.error);
    toast.success('Reactivated');
    router.refresh();
  }
  async function remove() {
    if (!confirm('Remove this person from the store?')) return;
    const r = await removeMembership(membershipId);
    if (r?.error) return toast.error(r.error);
    toast.success('Removed');
    router.refresh();
  }
  if (self) return <span className="text-xs text-muted-foreground">— can't modify yourself —</span>;
  return (
    <div className="flex justify-end gap-1">
      {active ? (
        <Button size="sm" variant="ghost" onClick={suspend}>Suspend</Button>
      ) : (
        <Button size="sm" variant="ghost" onClick={reactivate}>Reactivate</Button>
      )}
      <Button size="sm" variant="ghost" className="text-destructive" onClick={remove}>Remove</Button>
    </div>
  );
}
