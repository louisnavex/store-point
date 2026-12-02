'use server';
import { revalidatePath } from 'next/cache';
import { getDB } from '@/lib/db/sqlite';
import { usersRepo } from '@/lib/db/repositories/users.repo';
import { membershipsRepo } from '@/lib/db/repositories/memberships.repo';
import { auditRepo } from '@/lib/db/repositories/audit.repo';
import { activeRolesFor, isRootUser, requireUser } from '@/lib/auth/guards';
import { seedRootFromEnv } from '@/lib/auth/bootstrap';
import { can, normalizeRoles, rolesOf } from '@/lib/rbac';
import { Permission } from '@/lib/rbac';
import { ROLES, type Role } from '@/lib/types';

function ensure(roles: Role[] | undefined, perm: typeof Permission[keyof typeof Permission]) {
  if (!roles || roles.length === 0) throw new Error('No membership');
  if (!can(roles, perm)) throw new Error('Not allowed');
}

export async function addStaff(
  storeId: string,
  input: { name: string; email: string; password: string; roles: Role[] },
) {
  const session = await requireUser();
  if (!session.userId || session.activeStoreId !== storeId) return { error: 'Unauthorized' };
  const actorIsRoot = await isRootUser(session);
  if (!actorIsRoot) ensure(await activeRolesFor(session, storeId), Permission.UsersManage);
  const roles = normalizeRoles(input.roles);
  if (roles.length === 0) return { error: 'Pick at least one role.' };
  if (roles.includes('ROOT_ADMIN') && !actorIsRoot) return { error: 'Only root admin can grant ROOT_ADMIN.' };
  if (usersRepo.byEmail(input.email)) {
    return { error: 'A user with that email already exists. Use "Assign existing" to add them to this store.' };
  }
  try {
    const user = await usersRepo.create({
      email: input.email,
      name: input.name,
      password: input.password,
    });
    const membership = membershipsRepo.upsert(user.id, storeId, roles);
    auditRepo.record({
      storeId,
      actorId: session.userId,
      actorEmail: session.email ?? null,
      action: 'user.invite',
      entityType: 'Membership',
      entityId: membership.id,
      metadata: { userId: user.id, email: user.email, roles },
    });
    revalidatePath('/users');
    return { ok: true, userId: user.id };
  } catch (e) {
    return { error: (e as Error).message };
  }
}

export async function assignExistingStaff(
  storeId: string,
  input: { userId: string; roles: Role[] },
) {
  const session = await requireUser();
  if (!session.userId || session.activeStoreId !== storeId) return { error: 'Unauthorized' };
  const actorIsRoot = await isRootUser(session);
  if (!actorIsRoot) ensure(await activeRolesFor(session, storeId), Permission.UsersManage);

  const roles = normalizeRoles(input.roles);
  if (roles.length === 0) return { error: 'Pick at least one role.' };
  if (roles.includes('ROOT_ADMIN') && !actorIsRoot) {
    return { error: 'Only root admin can grant ROOT_ADMIN.' };
  }

  const targetUser = usersRepo.byId(input.userId);
  if (!targetUser) return { error: 'User not found.' };
  if (!actorIsRoot && targetUser.isRoot === 1) {
    return { error: 'Only root admin can manage root accounts.' };
  }

  if (!actorIsRoot) {
    const actorMemberships = membershipsRepo.forUser(session.userId);
    const actorManagedStoreIds = new Set(
      actorMemberships
        .filter((m) => can(rolesOf(m), Permission.UsersManage))
        .map((m) => m.storeId),
    );
    const targetMemberships = membershipsRepo.forUser(targetUser.id);
    const sharesManagedStore = targetMemberships.some((m) => actorManagedStoreIds.has(m.storeId));
    if (!sharesManagedStore) {
      return { error: 'You can only assign existing staff from stores you manage.' };
    }
  }

  if (membershipsRepo.activeRole(targetUser.id, storeId)) {
    return { error: 'This user is already an active member of this store.' };
  }

  const membership = membershipsRepo.upsert(targetUser.id, storeId, roles);
  auditRepo.record({
    storeId,
    actorId: session.userId,
    actorEmail: session.email ?? null,
    action: 'user.assign_existing',
    entityType: 'Membership',
    entityId: membership.id,
    metadata: { userId: targetUser.id, email: targetUser.email, roles },
  });
  revalidatePath('/users');
  revalidatePath('/stores');
  return { ok: true, userId: targetUser.id };
}

export async function setRoles(membershipId: string, roles: Role[]) {
  const normalized = normalizeRoles(roles);
  if (normalized.length === 0) return { error: 'A member must keep at least one role.' };
  if (normalized.some((r) => !ROLES.includes(r))) return { error: 'Bad role' };
  const session = await requireUser();
  if (!session.userId || !session.activeStoreId) return { error: 'Unauthorized' };
  const actorIsRoot = await isRootUser(session);
  if (!actorIsRoot) ensure(await activeRolesFor(session, session.activeStoreId), Permission.UsersManage);
  if (normalized.includes('ROOT_ADMIN') && !actorIsRoot) return { error: 'Only root admin can promote to ROOT_ADMIN.' };
  const m = getDB()
    .prepare<[string], import('@/lib/types').Membership>(
      'SELECT * FROM memberships WHERE id = ? AND deletedAt IS NULL',
    )
    .get(membershipId);
  if (!m) return { error: 'Not found' };
  if (m.storeId !== session.activeStoreId) return { error: 'Wrong store' };
  const from = rolesOf(m);
  if ((from.includes('ROOT_ADMIN') || normalized.includes('ROOT_ADMIN')) && !actorIsRoot) {
    return { error: 'Only root admin can change ROOT_ADMIN memberships.' };
  }
  if (m.userId === session.userId && from.includes('ROOT_ADMIN') && !normalized.includes('ROOT_ADMIN')) {
    return { error: 'You cannot demote yourself.' };
  }
  membershipsRepo.upsert(m.userId, m.storeId, normalized);
  auditRepo.record({
    storeId: m.storeId,
    actorId: session.userId,
    actorEmail: session.email ?? null,
    action: 'user.role_change',
    entityType: 'Membership',
    entityId: m.id,
    metadata: { userId: m.userId, from, to: normalized },
  });
  revalidatePath('/users');
  return { ok: true };
}

export async function suspendMembership(membershipId: string) {
  const session = await requireUser();
  if (!session.userId || !session.activeStoreId) return { error: 'Unauthorized' };
  const actorIsRoot = await isRootUser(session);
  if (!actorIsRoot) ensure(await activeRolesFor(session, session.activeStoreId), Permission.UsersManage);
  const target = getDB().prepare<[string], import('@/lib/types').Membership>('SELECT * FROM memberships WHERE id=? AND deletedAt IS NULL').get(membershipId);
  if (!target || target.storeId !== session.activeStoreId) return { error: 'Membership not found in the active store.' };
  if (rolesOf(target).includes('ROOT_ADMIN') && !actorIsRoot) return { error: 'Only root admin can suspend ROOT_ADMIN memberships.' };
  if (target.userId === session.userId) return { error: 'You cannot suspend yourself.' };
  membershipsRepo.setActive(membershipId, false);
  auditRepo.record({
    storeId: target.storeId,
    actorId: session.userId,
    actorEmail: session.email ?? null,
    action: 'user.suspend',
    entityType: 'Membership',
    entityId: target.id,
    metadata: { userId: target.userId },
  });
  revalidatePath('/users');
  return { ok: true };
}

export async function reactivateMembership(membershipId: string) {
  const session = await requireUser();
  if (!session.userId || !session.activeStoreId) return { error: 'Unauthorized' };
  const actorIsRoot = await isRootUser(session);
  if (!actorIsRoot) ensure(await activeRolesFor(session, session.activeStoreId), Permission.UsersManage);
  const target = getDB().prepare<[string], import('@/lib/types').Membership>('SELECT * FROM memberships WHERE id=? AND deletedAt IS NULL').get(membershipId);
  if (!target || target.storeId !== session.activeStoreId) return { error: 'Membership not found in the active store.' };
  if (rolesOf(target).includes('ROOT_ADMIN') && !actorIsRoot) return { error: 'Only root admin can reactivate ROOT_ADMIN memberships.' };
  membershipsRepo.setActive(membershipId, true);
  auditRepo.record({
    storeId: target.storeId,
    actorId: session.userId,
    actorEmail: session.email ?? null,
    action: 'user.reactivate',
    entityType: 'Membership',
    entityId: target.id,
    metadata: { userId: target.userId },
  });
  revalidatePath('/users');
  return { ok: true };
}

export async function removeMembership(membershipId: string) {
  const session = await requireUser();
  if (!session.userId || !session.activeStoreId) return { error: 'Unauthorized' };
  const actorIsRoot = await isRootUser(session);
  if (!actorIsRoot) ensure(await activeRolesFor(session, session.activeStoreId), Permission.UsersManage);
  const m = getDB()
    .prepare<[string], import('@/lib/types').Membership>(
      'SELECT * FROM memberships WHERE id = ? AND deletedAt IS NULL',
    )
    .get(membershipId);
  if (!m) return { error: 'Not found' };
  if (m.storeId !== session.activeStoreId) return { error: 'Membership not found in the active store.' };
  if (rolesOf(m).includes('ROOT_ADMIN') && !actorIsRoot) return { error: 'Only root admin can remove ROOT_ADMIN memberships.' };
  if (m.userId === session.userId) return { error: 'You cannot remove yourself.' };
  membershipsRepo.softDelete(membershipId);
  auditRepo.record({
    storeId: m.storeId,
    actorId: session.userId,
    actorEmail: session.email ?? null,
    action: 'user.remove',
    entityType: 'Membership',
    entityId: m.id,
    metadata: { userId: m.userId, roles: rolesOf(m) },
  });
  revalidatePath('/users');
  return { ok: true };
}

// ---- Seed helpers (also used by /setup page) ----

export async function bootstrapRootFromEnv() {
  // This runs on the public /setup screen before any account exists, so there
  // is no session to require — guard on the user table instead.
  const result = await seedRootFromEnv();
  if (result.status === 'exists') return { error: 'Already initialized.' };
  if (result.status === 'no-env') return { error: 'ROOT_ADMIN_EMAIL / ROOT_ADMIN_PASSWORD missing in .env.' };
  return { ok: true };
}
