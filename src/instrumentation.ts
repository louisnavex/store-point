// Next.js instrumentation hook — runs once per server process at boot.
// Validates env and ensures the SQLite schema is ready.
export async function register() {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return;
  // Validate env. Throws on misconfig.
  const { env } = await import('@/env');
  env();
  // Force SQLite migrations + warm-up.
  const { getDB } = await import('@/lib/db/sqlite');
  getDB();
  // Docker sets AUTO_SEED=1 so a fresh volume is bootstrapped from
  // ROOT_ADMIN_* env vars — the same outcome `npm run seed` gives locally.
  if (process.env.AUTO_SEED === '1') {
    const { seedRootFromEnv } = await import('@/lib/auth/bootstrap');
    const result = await seedRootFromEnv();
    // eslint-disable-next-line no-console
    console.log(`[boot] auto-seed: ${result.status}`);
  }
  // eslint-disable-next-line no-console
  console.log(`[boot] Store Point ready · sqlite=${process.env.SQLITE_PATH ?? './data/storepoint.db'} · mongo=${process.env.MONGODB_URI ? 'configured' : 'offline-mode'}`);
}
