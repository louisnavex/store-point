'use server';

import { z } from 'zod';
import { revalidatePath } from 'next/cache';
import type { IronSession } from 'iron-session';
import { activeRolesFor, requireUser } from '@/lib/auth/guards';
import type { SessionData } from '@/lib/auth/session';
import { can, Permission } from '@/lib/rbac';
import type { Role } from '@/lib/types';
import { procurementRepo } from '@/lib/db/repositories/procurement.repo';

type ActionResult = { ok: true; orderId?: string } | { error: string };

async function authorize(
  storeId: string,
  permission: (typeof Permission)[keyof typeof Permission],
): Promise<{ error: string } | { session: IronSession<SessionData>; roles: Role[] }> {
  const session = await requireUser();
  if (!session.userId) return { error: 'Unauthorized' as const };
  if (!session.activeStoreId || session.activeStoreId !== storeId) {
    return { error: 'Not allowed for this store.' as const };
  }
  const roles = await activeRolesFor(session, storeId);
  if (!roles) return { error: 'Not a member of this store.' as const };
  if (!can(roles, permission)) return { error: 'You do not have permission for this procurement action.' as const };
  return { session, roles };
}

function refreshProcurement(orderId?: string) {
  revalidatePath('/purchases');
  revalidatePath('/suppliers');
  revalidatePath('/finance');
  revalidatePath('/dashboard');
  if (orderId) revalidatePath(`/purchases/${orderId}`);
}

const optionalDate = z
  .string()
  .trim()
  .optional()
  .transform((value, ctx) => {
    if (!value) return null;
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Invalid date.' });
      return z.NEVER;
    }
    return date.toISOString();
  });

const supplierFields = {
  name: z.string().trim().min(2, 'Supplier name is too short.').max(120),
  contactName: z.string().trim().max(120).optional().default(''),
  email: z.string().trim().max(160).optional().default(''),
  phone: z.string().trim().max(60).optional().default(''),
  address: z.string().trim().max(300).optional().default(''),
  notes: z.string().trim().max(500).optional().default(''),
};

export async function createSupplier(
  storeId: string,
  input: {
    name: string;
    contactName?: string;
    email?: string;
    phone?: string;
    address?: string;
    notes?: string;
  },
): Promise<ActionResult> {
  const auth = await authorize(storeId, Permission.ProcurementManage);
  if ('error' in auth) return { error: auth.error };
  const parsed = z.object(supplierFields).safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  try {
    procurementRepo.createSupplier({ storeId, actorId: auth.session.userId!, ...parsed.data });
    refreshProcurement();
    return { ok: true };
  } catch (error) {
    return { error: (error as Error).message };
  }
}

export async function updateSupplier(
  storeId: string,
  input: {
    supplierId: string;
    name: string;
    contactName?: string;
    email?: string;
    phone?: string;
    address?: string;
    notes?: string;
  },
): Promise<ActionResult> {
  const auth = await authorize(storeId, Permission.ProcurementManage);
  if ('error' in auth) return { error: auth.error };
  const parsed = z
    .object({ supplierId: z.string().min(1), ...supplierFields })
    .safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  try {
    procurementRepo.updateSupplier({ storeId, actorId: auth.session.userId!, ...parsed.data });
    refreshProcurement();
    return { ok: true };
  } catch (error) {
    return { error: (error as Error).message };
  }
}

export async function archiveSupplier(storeId: string, supplierId: string): Promise<ActionResult> {
  const auth = await authorize(storeId, Permission.ProcurementManage);
  if ('error' in auth) return { error: auth.error };
  const parsed = z.string().min(1).safeParse(supplierId);
  if (!parsed.success) return { error: 'Missing supplier.' };
  try {
    procurementRepo.archiveSupplier({ storeId, actorId: auth.session.userId!, supplierId: parsed.data });
    refreshProcurement();
    return { ok: true };
  } catch (error) {
    return { error: (error as Error).message };
  }
}

export async function createPurchaseOrder(
  storeId: string,
  input: {
    supplierId: string;
    expectedAt?: string;
    notes?: string;
    place?: boolean;
    lines: Array<{ productId: string; qtyOrdered: number; unitCostCents: number }>;
  },
): Promise<ActionResult> {
  const auth = await authorize(storeId, Permission.ProcurementManage);
  if ('error' in auth) return { error: auth.error };
  const parsed = z
    .object({
      supplierId: z.string().min(1, 'Choose a supplier.'),
      expectedAt: optionalDate,
      notes: z.string().trim().max(500).optional().default(''),
      place: z.boolean().optional().default(true),
      lines: z
        .array(
          z.object({
            productId: z.string().min(1),
            qtyOrdered: z.coerce.number().int().positive('Order quantities must be positive.'),
            unitCostCents: z.coerce.number().int().nonnegative(),
          }),
        )
        .min(1, 'Add at least one product.'),
    })
    .safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  try {
    const order = procurementRepo.createPurchaseOrder({
      storeId,
      actorId: auth.session.userId!,
      supplierId: parsed.data.supplierId,
      expectedAt: parsed.data.expectedAt,
      notes: parsed.data.notes,
      place: parsed.data.place,
      lines: parsed.data.lines,
    });
    refreshProcurement(order.id);
    return { ok: true, orderId: order.id };
  } catch (error) {
    return { error: (error as Error).message };
  }
}

export async function placePurchaseOrder(storeId: string, purchaseOrderId: string): Promise<ActionResult> {
  const auth = await authorize(storeId, Permission.ProcurementManage);
  if ('error' in auth) return { error: auth.error };
  const parsed = z.string().min(1).safeParse(purchaseOrderId);
  if (!parsed.success) return { error: 'Missing purchase order.' };
  try {
    procurementRepo.placePurchaseOrder({ storeId, actorId: auth.session.userId!, purchaseOrderId: parsed.data });
    refreshProcurement(parsed.data);
    return { ok: true };
  } catch (error) {
    return { error: (error as Error).message };
  }
}

export async function cancelPurchaseOrder(storeId: string, purchaseOrderId: string): Promise<ActionResult> {
  const auth = await authorize(storeId, Permission.ProcurementManage);
  if ('error' in auth) return { error: auth.error };
  const parsed = z.string().min(1).safeParse(purchaseOrderId);
  if (!parsed.success) return { error: 'Missing purchase order.' };
  try {
    procurementRepo.cancelPurchaseOrder({ storeId, actorId: auth.session.userId!, purchaseOrderId: parsed.data });
    refreshProcurement(parsed.data);
    return { ok: true };
  } catch (error) {
    return { error: (error as Error).message };
  }
}

export async function receivePurchaseOrder(
  storeId: string,
  input: {
    purchaseOrderId: string;
    lines: Array<{ lineId: string; qty: number }>;
    note?: string;
    paidFromAccountId?: string | null;
    occurredAt?: string;
  },
): Promise<ActionResult> {
  const auth = await authorize(storeId, Permission.ProcurementReceive);
  if ('error' in auth) return { error: auth.error };
  const parsed = z
    .object({
      purchaseOrderId: z.string().min(1),
      lines: z
        .array(
          z.object({
            lineId: z.string().min(1),
            qty: z.coerce.number().int().positive('Received quantities must be positive.'),
          }),
        )
        .min(1, 'Add at least one quantity to receive.'),
      note: z.string().trim().max(300).optional().default(''),
      paidFromAccountId: z.string().trim().min(1).nullable().optional().default(null),
      occurredAt: optionalDate,
    })
    .safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  if (parsed.data.paidFromAccountId && !can(auth.roles, Permission.ProcurementPay)) {
    return { error: 'You can receive stock but not pay the supplier. Leave payment for a manager.' };
  }
  try {
    procurementRepo.receivePurchaseOrder({
      storeId,
      actorId: auth.session.userId!,
      purchaseOrderId: parsed.data.purchaseOrderId,
      lines: parsed.data.lines,
      note: parsed.data.note,
      paidFromAccountId: parsed.data.paidFromAccountId,
      occurredAt: parsed.data.occurredAt ?? undefined,
    });
    refreshProcurement(parsed.data.purchaseOrderId);
    return { ok: true };
  } catch (error) {
    return { error: (error as Error).message };
  }
}

export async function payPurchaseOrder(
  storeId: string,
  input: { purchaseOrderId: string; accountId: string; occurredAt?: string },
): Promise<ActionResult> {
  const auth = await authorize(storeId, Permission.ProcurementPay);
  if ('error' in auth) return { error: auth.error };
  const parsed = z
    .object({
      purchaseOrderId: z.string().min(1),
      accountId: z.string().min(1, 'Choose an account.'),
      occurredAt: optionalDate,
    })
    .safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  try {
    procurementRepo.payPurchaseOrder({
      storeId,
      actorId: auth.session.userId!,
      purchaseOrderId: parsed.data.purchaseOrderId,
      accountId: parsed.data.accountId,
      occurredAt: parsed.data.occurredAt ?? undefined,
    });
    refreshProcurement(parsed.data.purchaseOrderId);
    return { ok: true };
  } catch (error) {
    return { error: (error as Error).message };
  }
}
