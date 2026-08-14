import { redirect } from 'next/navigation';
import { getOptionalUser } from '@/lib/auth/guards';
import { needsSetup } from '@/lib/auth/bootstrap';

export default async function HomePage() {
  // One-time bootstrap gate: only send to /setup before a root admin exists.
  if (await needsSetup()) redirect('/setup');
  const u = await getOptionalUser();
  if (!u) redirect('/login');
  if (!u.activeStoreId) redirect('/stores');
  redirect('/dashboard');
}
