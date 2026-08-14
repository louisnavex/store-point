// Bootstrap helpers — run from server actions/server components.
import { getDB } from '@/lib/db/sqlite';
import { usersRepo } from '@/lib/db/repositories/users.repo';
import { storesRepo } from '@/lib/db/repositories/stores.repo';
import { membershipsRepo } from '@/lib/db/repositories/memberships.repo';
import { productsRepo } from '@/lib/db/repositories/products.repo';
import { demoProducts } from '@/lib/demo-data';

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

export type SeedRootResult =
  | { status: 'created' }
  | { status: 'exists' }
  | { status: 'no-env' };

/**
 * Idempotently create the root admin (plus a sample store and demo products)
 * from ROOT_ADMIN_* env vars. Skips when a root already exists or the env
 * vars are absent. Used by the /setup "use .env credentials" button and by the
 * Docker AUTO_SEED boot hook so `docker compose up` behaves like `npm run seed`.
 */
export async function seedRootFromEnv(): Promise<SeedRootResult> {
  if (await rootExists()) return { status: 'exists' };
  const email = process.env.ROOT_ADMIN_EMAIL ?? '';
  const password = process.env.ROOT_ADMIN_PASSWORD ?? '';
  if (!email || !password) return { status: 'no-env' };
  const name = process.env.ROOT_ADMIN_NAME ?? 'Root';

  const root = await usersRepo.create({ email, password, name, isRoot: true });

  const currency = (process.env.SEED_STORE_CURRENCY ?? 'USD').trim().toUpperCase() || 'USD';
  const symbol = process.env.SEED_STORE_CURRENCY_SYMBOL?.trim() ?? '';
  const slug = `store-${Math.random().toString(36).slice(2, 6)}-${Date.now().toString(36).slice(-4)}`;
  const store = storesRepo.create({
    slug,
    name: 'Greenmarket Demo',
    currency,
    brand: { accent: '#10b981', tagline: 'Fresh. Local. Daily.', currencySymbol: symbol || undefined },
  });
  membershipsRepo.upsert(root.id, store.id, ['ROOT_ADMIN']);
  for (const p of demoProducts(currency)) productsRepo.create(store.id, p);

  return { status: 'created' };
}
