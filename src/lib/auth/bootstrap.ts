// Bootstrap helpers — run from server actions/server components.
import { getDB } from '@/lib/db/sqlite';
import { usersRepo } from '@/lib/db/repositories/users.repo';

export async function hasAnyUser(): Promise<boolean> {
  // Defensive: even if seeding is concurrent, use COUNT.
  const row = getDB()
    .prepare<[], { count: number }>('SELECT COUNT(*) as count FROM users WHERE deletedAt IS NULL')
    .get();
  return (row?.count ?? 0) > 0;
}

export async function rootExists(): Promise<boolean> {
  const u = usersRepo.list();
  return u.some((x) => x.isRoot === 1);
}

/**
 * One-time setup is complete once a root admin exists. Using root (rather than
 * "any user") prevents a stray non-root user from permanently locking the
 * /setup screen while there is still no root to manage the platform.
 */
export async function needsSetup(): Promise<boolean> {
  return !(await rootExists());
}
