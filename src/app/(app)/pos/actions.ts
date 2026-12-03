'use server';
import { z } from 'zod';
import { revalidatePath } from 'next/cache';
import { activeRolesFor, requireUser } from '@/lib/auth/guards';
import { salesRepo } from '@/lib/db/repositories/sales.repo';
import { can } from '@/lib/rbac';
import { Permission } from '@/lib/rbac';
import type { PosShift } from '@/lib/types';

const lineSchema = z.object({
  productId: z.string().min(1),
  variantId: z.string().min(1).nullable().optional(),
  qty: z.number().int().positive(),
});

const splitPaymentSchema = z.object({
  method: z.enum(['cash', 'mobile', 'card', 'other']),
  amountCents: z.number().int().positive(),
});

const inputSchema = z.object({
  customerId: z.string().nullable().optional(),
  paymentMethod: z.enum(['cash', 'mobile', 'card', 'other']).default('cash'),
  payments: z.array(splitPaymentSchema).min(1).max(8).optional(),
  discountCents: z.coerce.number().int().nonnegative().default(0),
  lines: z.array(lineSchema).min(1),
  idempotencyKey: z.string().min(1).max(80).optional(),
});

const openShiftSchema = z.object({
  openingFloatCents: z.number().int().min(0).max(100_000_000),
  note: z.string().trim().max(300).optional().default(''),
});

const closeShiftSchema = z.object({
  shiftId: z.string().min(1),
  countedCashCents: z.number().int().min(0).max(100_000_000),
  note: z.string().trim().max(300).optional().default(''),
});

export type CheckoutActionResult =
  | { ok: true; saleId: string; receiptNumber: string }
  | { ok: false; error: string };

export async function checkout(_prev: unknown, fd: FormData): Promise<CheckoutActionResult> {
  // ---- Identity / authorization come from the session, never the form ----
  const session = await requireUser();
  if (!session.userId) return { ok: false, error: 'Unauthorized' };
  if (!session.activeStoreId) return { ok: false, error: 'No active store' };

  const roles = await activeRolesFor(session, session.activeStoreId);
  if (!roles) return { ok: false, error: 'Not a member of this store' };
  if (!can(roles, Permission.SalesCreate)) {
    return { ok: false, error: 'You do not have permission to make sales' };
  }

  // ---- Input (excluding identity) ----
  let rawLines: unknown = [];
  try {
    rawLines = JSON.parse(String(fd.get('lines') ?? '[]'));
  } catch {
    return { ok: false, error: 'Bad cart data' };
  }
  let rawPayments: unknown = undefined;
  const paymentsStr = fd.get('payments');
  if (typeof paymentsStr === 'string' && paymentsStr.trim().length > 0) {
    try {
      rawPayments = JSON.parse(paymentsStr);
    } catch {
      return { ok: false, error: 'Bad split payment data' };
    }
  }

  const parsed = inputSchema.safeParse({
    customerId: fd.get('customerId') || null,
    paymentMethod: fd.get('paymentMethod') || 'cash',
    payments: rawPayments,
    discountCents: fd.get('discountCents') || '0',
    lines: rawLines,
    idempotencyKey: fd.get('idempotencyKey') || undefined,
  });
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0].message };

  try {
    const result = salesRepo.checkout({
      storeId: session.activeStoreId,
      cashierId: session.userId,
      customerId: parsed.data.customerId ?? null,
      paymentMethod: parsed.data.paymentMethod,
      payments: parsed.data.payments,
      discountCents: parsed.data.discountCents,
      lines: parsed.data.lines,
      idempotencyKey: parsed.data.idempotencyKey,
    });
    revalidatePath('/dashboard');
    revalidatePath('/sales');
    revalidatePath('/reports/cashup');
    revalidatePath('/pos');
    return { ok: true, saleId: result.sale.id, receiptNumber: result.receiptNumber };
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
}

export async function openShiftAction(raw: {
  openingFloatCents: number;
  note?: string;
}): Promise<{ ok: true; shift: PosShift } | { ok: false; error: string }> {
  const session = await requireUser();
  if (!session.userId) return { ok: false, error: 'Unauthorized' };
  if (!session.activeStoreId) return { ok: false, error: 'No active store' };

  const roles = await activeRolesFor(session, session.activeStoreId);
  if (!roles) return { ok: false, error: 'Not a member of this store' };
  if (!can(roles, Permission.SalesCreate)) {
    return { ok: false, error: 'You do not have permission to operate the cash register' };
  }

  const parsed = openShiftSchema.safeParse(raw);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0].message };

  try {
    const shift = salesRepo.openShift({
      storeId: session.activeStoreId,
      cashierId: session.userId,
      actorEmail: session.email ?? null,
      openingFloatCents: parsed.data.openingFloatCents,
      note: parsed.data.note,
    });
    revalidatePath('/pos');
    revalidatePath('/reports/cashup');
    return { ok: true, shift };
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
}

export async function closeShiftAction(raw: {
  shiftId: string;
  countedCashCents: number;
  note?: string;
}): Promise<{ ok: true; shift: PosShift } | { ok: false; error: string }> {
  const session = await requireUser();
  if (!session.userId) return { ok: false, error: 'Unauthorized' };
  if (!session.activeStoreId) return { ok: false, error: 'No active store' };

  const roles = await activeRolesFor(session, session.activeStoreId);
  if (!roles) return { ok: false, error: 'Not a member of this store' };
  if (!can(roles, Permission.SalesCreate)) {
    return { ok: false, error: 'You do not have permission to close the register drawer' };
  }

  const parsed = closeShiftSchema.safeParse(raw);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0].message };

  try {
    const shift = salesRepo.closeShift({
      storeId: session.activeStoreId,
      shiftId: parsed.data.shiftId,
      actorId: session.userId,
      actorEmail: session.email ?? null,
      countedCashCents: parsed.data.countedCashCents,
      note: parsed.data.note,
    });
    revalidatePath('/pos');
    revalidatePath('/reports/cashup');
    return { ok: true, shift };
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
}
