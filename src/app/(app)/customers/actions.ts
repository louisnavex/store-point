'use server';
import { z } from 'zod';
import { revalidatePath } from 'next/cache';
import { activeRolesFor, requireUser } from '@/lib/auth/guards';
import { customersRepo } from '@/lib/db/repositories/customers.repo';
import { can } from '@/lib/rbac';
import { Permission } from '@/lib/rbac';
import type { Customer } from '@/lib/types';

const inputSchema = z.object({
  name: z.string().trim().min(1, 'Name is required').max(120),
  phone: z.string().trim().max(40).optional().default(''),
  email: z.string().trim().email('Invalid email').or(z.literal('')).optional().default(''),
  notes: z.string().trim().max(500).optional().default(''),
});

const updateSchema = inputSchema.extend({
  id: z.string().min(1),
});

export type CustomerActionResult =
  | { ok: true; customer?: Customer }
  | { ok: false; error: string };

async function authWrite(): Promise<{ ok: true; storeId: string } | { ok: false; error: string }> {
  const session = await requireUser();
  if (!session.userId) return { ok: false, error: 'Unauthorized' };
  if (!session.activeStoreId) return { ok: false, error: 'No active store' };

  const roles = await activeRolesFor(session, session.activeStoreId);
  if (!roles) return { ok: false, error: 'Not a member of this store' };
  if (!can(roles, Permission.CustomersWrite)) {
    return { ok: false, error: 'You do not have permission to manage customers' };
  }
  return { ok: true, storeId: session.activeStoreId };
}

export async function createCustomer(
  raw: z.infer<typeof inputSchema>,
): Promise<{ ok: true; customer: Customer } | { ok: false; error: string }> {
  const auth = await authWrite();
  if (!auth.ok) return auth;

  const parsed = inputSchema.safeParse({
    name: raw.name ?? '',
    phone: raw.phone ?? '',
    email: raw.email ?? '',
    notes: raw.notes ?? '',
  });
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0].message };

  try {
    const customer = customersRepo.create(auth.storeId, parsed.data);
    revalidatePath('/customers');
    revalidatePath('/pos');
    return { ok: true, customer };
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
}

export async function updateCustomer(raw: z.infer<typeof updateSchema>): Promise<CustomerActionResult> {
  const auth = await authWrite();
  if (!auth.ok) return auth;

  const parsed = updateSchema.safeParse({
    id: raw.id,
    name: raw.name ?? '',
    phone: raw.phone ?? '',
    email: raw.email ?? '',
    notes: raw.notes ?? '',
  });
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0].message };

  try {
    const updated = customersRepo.update(auth.storeId, parsed.data.id, {
      name: parsed.data.name,
      phone: parsed.data.phone,
      email: parsed.data.email,
      notes: parsed.data.notes,
    });
    if (!updated) return { ok: false, error: 'Customer not found.' };
    revalidatePath('/customers');
    revalidatePath('/pos');
    return { ok: true };
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
}

export async function deleteCustomer(customerId: string): Promise<CustomerActionResult> {
  const auth = await authWrite();
  if (!auth.ok) return auth;

  const id = z.string().min(1).safeParse(customerId);
  if (!id.success) return { ok: false, error: 'Invalid customer ID.' };

  try {
    const ok = customersRepo.softDelete(auth.storeId, id.data);
    if (!ok) return { ok: false, error: 'Customer not found.' };
    revalidatePath('/customers');
    revalidatePath('/pos');
    return { ok: true };
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
}
