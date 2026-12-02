'use server';

import { z } from 'zod';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { activeRolesFor, isRootUser, requireUser } from '@/lib/auth/guards';
import { can, Permission } from '@/lib/rbac';
import { parseBrand, storesRepo } from '@/lib/db/repositories/stores.repo';
import { membershipsRepo } from '@/lib/db/repositories/memberships.repo';
import { financeRepo } from '@/lib/db/repositories/finance.repo';
import { auditRepo } from '@/lib/db/repositories/audit.repo';

const createSchema = z.object({
  name: z.string().trim().min(1, 'Name is required').max(120),
  slug: z
    .string()
    .trim()
    .toLowerCase()
    .min(2)
    .max(40)
    .regex(/^[a-z0-9-]+$/, 'Lowercase letters, digits, hyphens only'),
  currency: z.string().trim().min(1).max(8).transform((v) => v.toUpperCase()).default('USD'),
  currencySymbol: z.string().trim().max(10).optional().default(''),
});

export async function createStore(_prev: unknown, fd: FormData) {
  const session = await requireUser();
  if (!session.userId || !(await isRootUser(session))) {
    return { error: 'Only the root admin can create stores.' };
  }
  const parsed = createSchema.safeParse({
    name: fd.get('name'),
    slug: fd.get('slug'),
    currency: fd.get('currency') ?? 'USD',
    currencySymbol: fd.get('currencySymbol') ?? '',
  });
  if (!parsed.success) {
    return { error: parsed.error.issues[0].message };
  }
  if (storesRepo.bySlug(parsed.data.slug)) {
    return { error: 'That slug is already taken.' };
  }
  const store = storesRepo.create({
    name: parsed.data.name,
    slug: parsed.data.slug,
    currency: parsed.data.currency,
    brand: { currencySymbol: parsed.data.currencySymbol || undefined },
  });
  membershipsRepo.upsert(session.userId, store.id, ['ROOT_ADMIN']);
  financeRepo.ensureDefaults(store.id);
  auditRepo.record({
    storeId: store.id,
    actorId: session.userId,
    actorEmail: session.email ?? null,
    action: 'store.create',
    entityType: 'Store',
    entityId: store.id,
    metadata: { name: store.name, slug: store.slug, currency: store.currency },
  });
  session.memberships = [
    ...(session.memberships ?? []),
    { storeId: store.id, storeName: store.name, role: 'ROOT_ADMIN', roles: ['ROOT_ADMIN'] },
  ];
  session.activeStoreId = store.id;
  await session.save();
  revalidatePath('/stores');
  revalidatePath('/', 'layout');
  redirect('/dashboard');
}

const updateSchema = z.object({
  storeId: z.string().min(1),
  name: z.string().trim().min(1, 'Name is required').max(120),
  currency: z.string().trim().min(1).max(8).transform((v) => v.toUpperCase()),
  currencySymbol: z.string().trim().max(10).optional().default(''),
  tagline: z.string().trim().max(140).optional().default(''),
});

export async function updateStoreDetails(raw: z.infer<typeof updateSchema>) {
  const session = await requireUser();
  if (!session.userId) return { error: 'Unauthorized' };
  const parsed = updateSchema.safeParse(raw);
  if (!parsed.success) return { error: parsed.error.issues[0].message };

  const root = await isRootUser(session);
  if (!root) {
    const roles = await activeRolesFor(session, parsed.data.storeId);
    if (!can(roles, Permission.StoreBrand)) {
      return { error: 'You do not have permission to edit this store.' };
    }
  }

  const existing = storesRepo.byId(parsed.data.storeId);
  if (!existing) return { error: 'Store not found.' };

  storesRepo.update(existing.id, {
    name: parsed.data.name,
    currency: parsed.data.currency,
  });
  const currentBrand = parseBrand(existing.brandJson);
  storesRepo.updateBrand(existing.id, {
    ...currentBrand,
    currencySymbol: parsed.data.currencySymbol || undefined,
    tagline: parsed.data.tagline || undefined,
  });

  auditRepo.record({
    storeId: existing.id,
    actorId: session.userId,
    actorEmail: session.email ?? null,
    action: 'store.update',
    entityType: 'Store',
    entityId: existing.id,
    metadata: {
      name: parsed.data.name,
      currency: parsed.data.currency,
    },
  });

  revalidatePath('/stores');
  revalidatePath('/', 'layout');
  return { ok: true };
}
