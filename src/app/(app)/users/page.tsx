import { redirect } from 'next/navigation';
import { isRootUser, requireActiveStore, can } from '@/lib/auth/guards';
import { Permission, ROLES, ROLE_LABEL, ROLE_DESCRIPTION, rolesOf } from '@/lib/rbac';
import { membershipsRepo } from '@/lib/db/repositories/memberships.repo';
import { usersRepo } from '@/lib/db/repositories/users.repo';
import { storesRepo } from '@/lib/db/repositories/stores.repo';
import { multistoreRepo } from '@/lib/db/repositories/multistore.repo';
import { PageHeader } from '@/components/ui/page-header';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { AddStaffDialog } from './add-staff-dialog';
import type { ExistingStaffCandidate } from './add-staff-form';
import { UsersClient, type StaffMemberItem } from './users-client';

export default async function UsersPage() {
  const { storeId, roles, session } = await requireActiveStore();
  if (!can(roles, Permission.UsersManage)) redirect('/dashboard');

  const store = storesRepo.byId(storeId)!;
  const actorIsRoot = await isRootUser(session);
  const managedStores = multistoreRepo.authorizedStoresWithPermission(
    session.userId!,
    actorIsRoot,
    Permission.UsersManage,
  );
  const managedStoreNameById = new Map(managedStores.map((s) => [s.id, s.name]));

  // Managers manage staff, not the root admin: hide the root account (and its
  // ROOT_ADMIN role option) from anyone who isn't root themselves.
  const memberships = membershipsRepo
    .forStore(storeId)
    .filter((m) => actorIsRoot || usersRepo.byId(m.userId)?.isRoot !== 1);
  const userIds = memberships.map((m) => m.userId);
  const allUsers = userIds
    .map((id) => usersRepo.byId(id))
    .filter((u): u is NonNullable<ReturnType<typeof usersRepo.byId>> => !!u);

  const activeMemberIds = new Set(membershipsRepo.forStore(storeId).map((m) => m.userId));
  const assignableUsers: ExistingStaffCandidate[] = [];
  for (const u of usersRepo.list()) {
    if (activeMemberIds.has(u.id)) continue;
    if (!actorIsRoot && u.isRoot === 1) continue;
    const uMemberships = membershipsRepo.forUser(u.id);
    const sharedStoreNames = uMemberships
      .filter((m) => managedStoreNameById.has(m.storeId))
      .map((m) => managedStoreNameById.get(m.storeId)!);
    if (!actorIsRoot && sharedStoreNames.length === 0) continue;
    assignableUsers.push({
      id: u.id,
      name: u.name,
      email: u.email,
      storeNames: sharedStoreNames,
    });
  }

  const availableRoles = ROLES.filter((r) => !(r === 'ROOT_ADMIN' && !actorIsRoot));

  const members: StaffMemberItem[] = allUsers.map((u) => {
    const m = memberships.find((mm) => mm.userId === u.id)!;
    const isSelf = u.id === session.userId;
    const otherStoreNames = membershipsRepo
      .forUser(u.id)
      .filter((mm) => mm.storeId !== storeId && managedStoreNameById.has(mm.storeId))
      .map((mm) => managedStoreNameById.get(mm.storeId)!);

    return {
      membershipId: m.id,
      userId: u.id,
      name: u.name,
      email: u.email,
      roles: rolesOf(m),
      active: m.active === 1,
      isSelf,
      otherStoreNames,
    };
  });

  return (
    <div>
      <PageHeader
        title="Staff & roles"
        description={
          <>
            Manage who has access to <strong>{store.name}</strong> and what they can do.
          </>
        }
        actions={
          <AddStaffDialog
            storeId={storeId}
            availableRoles={availableRoles}
            existingUsers={assignableUsers}
          />
        }
      />

      <UsersClient
        storeId={storeId}
        members={members}
        availableRoles={availableRoles}
        assignableUsers={assignableUsers}
      />

      <Card className="mt-6">
        <CardHeader>
          <CardTitle className="text-base">Role reference</CardTitle>
          <CardDescription>What each role can do in this store.</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-3 text-sm sm:grid-cols-2 lg:grid-cols-3">
          {availableRoles.map((r) => (
            <div key={r} className="rounded-md border bg-muted/30 p-3">
              <div className="font-semibold">{ROLE_LABEL[r]}</div>
              <div className="text-xs text-muted-foreground">{ROLE_DESCRIPTION[r]}</div>
            </div>
          ))}
        </CardContent>
      </Card>
    </div>
  );
}
