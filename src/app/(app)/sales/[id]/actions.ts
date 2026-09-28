'use server';
import { z } from 'zod';
import { revalidatePath } from 'next/cache';
import { activeRolesFor, requireUser } from '@/lib/auth/guards';
import { salesRepo } from '@/lib/db/repositories/sales.repo';
import { can } from '@/lib/rbac';
import { Permission } from '@/lib/rbac';

const lineSchema = z.object({
  saleItemId: z.string().min(1),
  qty: z.number().int().positive(),
});

const inputSchema = z.object({
  saleId: z.string().min(1),
  reason: z.string().max(500).optional().default(''),
  lines: z.array(lineSchema).min(1),
  idempotencyKey: z.string().min(1).max(80).optional(),
});

const purgeSchema = z.object({
  saleId: z.string().min(1),
  reason: z
    .string()
    .trim()
    .min(4, 'A purge reason is required (at least 4 characters).')
    .max(500, 'Keep the purge reason under 500 characters.'),
});

export type RefundActionResult = { ok: true } | { ok: false; error: string };

export async function refundSale(_prev: unknown, fd: FormData): Promise<RefundActionResult> {
  const session = await requireUser();
  if (!session.userId) return { ok: false, error: 'Unauthorized' };
  if (!session.activeStoreId) return { ok: false, error: 'No active store' };

  const roles = await activeRolesFor(session, session.activeStoreId);
  if (!roles) return { ok: false, error: 'Not a member of this store' };
  if (!can(roles, Permission.SalesRefund)) {
    return { ok: false, error: 'You do not have permission to refund' };
  }

  let rawLines: unknown = [];
  try {
    rawLines = JSON.parse(String(fd.get('lines') ?? '[]'));
  } catch {
    return { ok: false, error: 'Bad input' };
  }
  const parsed = inputSchema.safeParse({
    saleId: fd.get('saleId'),
    reason: fd.get('reason') ?? '',
    lines: rawLines,
    idempotencyKey: fd.get('idempotencyKey') || undefined,
  });
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0].message };

  try {
    // salesRepo.refund scopes the lookup by storeId. We pin to session identity,
    // ignoring any forge attempts on the form data.
    salesRepo.refund({
      storeId: session.activeStoreId,
      saleId: parsed.data.saleId,
      cashierId: session.userId,
      reason: parsed.data.reason,
      lines: parsed.data.lines,
      idempotencyKey: parsed.data.idempotencyKey,
    });
    revalidatePath(`/sales/${parsed.data.saleId}`);
    revalidatePath('/sales');
    revalidatePath('/dashboard');
    revalidatePath('/reports/cashup');
    return { ok: true };
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
}

/**
 * Purge (enterprise-style void) a mistaken sale. ROOT_ADMIN only — a store
 * manager must never be able to wipe transactions to hide money movement.
 * The record is soft-deleted, unsold stock is restocked, and an immutable
 * audit entry is committed in the same transaction. Purged records disappear
 * from every sales/report view for all roles and remain visible only to
 * higher-ups (SalesPurgedRead).
 */
export async function purgeSale(_prev: unknown, fd: FormData): Promise<RefundActionResult> {
  const session = await requireUser();
  if (!session.userId) return { ok: false, error: 'Unauthorized' };
  if (!session.activeStoreId) return { ok: false, error: 'No active store' };

  const roles = await activeRolesFor(session, session.activeStoreId);
  if (!roles) return { ok: false, error: 'Not a member of this store' };
  if (!can(roles, Permission.SalesPurge)) {
    return { ok: false, error: 'Only the platform administrator can purge sales records.' };
  }

  const parsed = purgeSchema.safeParse({
    saleId: fd.get('saleId'),
    reason: fd.get('reason') ?? '',
  });
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0].message };

  try {
    salesRepo.purge({
      storeId: session.activeStoreId,
      saleId: parsed.data.saleId,
      actorId: session.userId,
      actorEmail: session.email ?? null,
      reason: parsed.data.reason,
    });
    revalidatePath(`/sales/${parsed.data.saleId}`);
    revalidatePath('/sales');
    revalidatePath('/dashboard');
    revalidatePath('/reports/cashup');
    revalidatePath('/reports/profit');
    revalidatePath('/settings/audit');
    return { ok: true };
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
}
