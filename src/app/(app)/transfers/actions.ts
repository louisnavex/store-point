'use server';

import { z } from 'zod';
import { revalidatePath } from 'next/cache';
import { requireUser } from '@/lib/auth/guards';
import { transfersRepo } from '@/lib/db/repositories/transfers.repo';

const transferSchema = z.object({
  fromStoreId: z.string().min(1, 'Pick a source store.'),
  toStoreId: z.string().min(1, 'Pick a destination store.'),
  note: z.string().trim().max(240).optional().default(''),
  autoCreateMissing: z.boolean().optional().default(false),
  lines: z
    .array(
      z.object({
        fromProductId: z.string().min(1),
        qty: z.number().int().positive('Quantity must be at least 1.'),
      }),
    )
    .min(1, 'Add at least one product to transfer.'),
});

export async function executeStockTransfer(raw: z.infer<typeof transferSchema>) {
  const session = await requireUser();
  if (!session.userId) return { error: 'Unauthorized' };

  const parsed = transferSchema.safeParse(raw);
  if (!parsed.success) {
    return { error: parsed.error.issues[0].message };
  }

  try {
    const transfer = transfersRepo.transferStock({
      fromStoreId: parsed.data.fromStoreId,
      toStoreId: parsed.data.toStoreId,
      actorId: session.userId,
      note: parsed.data.note,
      autoCreateMissing: parsed.data.autoCreateMissing,
      lines: parsed.data.lines,
    });
    revalidatePath('/transfers');
    revalidatePath('/products');
    revalidatePath('/dashboard');
    revalidatePath('/stores');
    return { ok: true, number: transfer.number, totalQty: transfer.totalQty };
  } catch (e) {
    return { error: (e as Error).message };
  }
}

const cloneSchema = z.object({
  fromStoreId: z.string().min(1, 'Pick a source store.'),
  toStoreId: z.string().min(1, 'Pick a destination store.'),
  productIds: z.array(z.string().min(1)).min(1, 'Pick at least one product to copy.'),
});

export async function cloneCatalogProducts(raw: z.infer<typeof cloneSchema>) {
  const session = await requireUser();
  if (!session.userId) return { error: 'Unauthorized' };

  const parsed = cloneSchema.safeParse(raw);
  if (!parsed.success) {
    return { error: parsed.error.issues[0].message };
  }

  try {
    const res = transfersRepo.cloneProducts({
      fromStoreId: parsed.data.fromStoreId,
      toStoreId: parsed.data.toStoreId,
      actorId: session.userId,
      productIds: parsed.data.productIds,
    });
    revalidatePath('/transfers');
    revalidatePath('/products');
    revalidatePath('/stores');
    return { ok: true, ...res };
  } catch (e) {
    return { error: (e as Error).message };
  }
}
