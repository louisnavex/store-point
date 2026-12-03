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
  mode: z.enum(['immediate', 'dispatch']).optional().default('immediate'),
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
      mode: parsed.data.mode,
      lines: parsed.data.lines,
    });
    revalidatePath('/transfers');
    revalidatePath('/products');
    revalidatePath('/dashboard');
    revalidatePath('/stores');
    return {
      ok: true,
      number: transfer.number,
      totalQty: transfer.totalQty,
      status: transfer.status,
    };
  } catch (e) {
    return { error: (e as Error).message };
  }
}

const receiveSchema = z.object({
  transferId: z.string().min(1),
  note: z.string().trim().max(240).optional().default(''),
  receivedQtys: z.record(z.string(), z.number().int().nonnegative()).optional(),
});

export async function receiveTransferAction(raw: z.infer<typeof receiveSchema>) {
  const session = await requireUser();
  if (!session.userId) return { error: 'Unauthorized' };

  const parsed = receiveSchema.safeParse(raw);
  if (!parsed.success) return { error: parsed.error.issues[0].message };

  try {
    const res = transfersRepo.receiveTransfer({
      transferId: parsed.data.transferId,
      actorId: session.userId,
      note: parsed.data.note,
      receivedQtys: parsed.data.receivedQtys,
    });
    revalidatePath('/transfers');
    revalidatePath('/products');
    revalidatePath('/dashboard');
    revalidatePath('/stores');
    return { ok: true, id: res.id };
  } catch (e) {
    return { error: (e as Error).message };
  }
}

const cancelSchema = z.object({
  transferId: z.string().min(1),
  note: z.string().trim().max(240).optional().default(''),
});

export async function cancelTransferAction(raw: z.infer<typeof cancelSchema>) {
  const session = await requireUser();
  if (!session.userId) return { error: 'Unauthorized' };

  const parsed = cancelSchema.safeParse(raw);
  if (!parsed.success) return { error: parsed.error.issues[0].message };

  try {
    const res = transfersRepo.cancelTransfer({
      transferId: parsed.data.transferId,
      actorId: session.userId,
      note: parsed.data.note,
    });
    revalidatePath('/transfers');
    revalidatePath('/products');
    revalidatePath('/dashboard');
    revalidatePath('/stores');
    return { ok: true, id: res.id };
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

const syncSchema = z.object({
  fromStoreId: z.string().min(1),
  toStoreIds: z.array(z.string().min(1)).min(1, 'Select at least one target branch.'),
  skus: z.array(z.string().min(1)).min(1, 'Select at least one SKU to synchronize.'),
  syncSell: z.boolean().default(true),
  syncCost: z.boolean().default(false),
  syncActive: z.boolean().default(false),
  syncDescription: z.boolean().default(false),
});

export async function syncBranchCatalogAction(raw: z.infer<typeof syncSchema>) {
  const session = await requireUser();
  if (!session.userId) return { error: 'Unauthorized' };

  const parsed = syncSchema.safeParse(raw);
  if (!parsed.success) return { error: parsed.error.issues[0].message };

  try {
    const res = transfersRepo.syncBranchCatalog({
      fromStoreId: parsed.data.fromStoreId,
      toStoreIds: parsed.data.toStoreIds,
      actorId: session.userId,
      skus: parsed.data.skus,
      syncSell: parsed.data.syncSell,
      syncCost: parsed.data.syncCost,
      syncActive: parsed.data.syncActive,
      syncDescription: parsed.data.syncDescription,
    });
    revalidatePath('/transfers');
    revalidatePath('/products');
    revalidatePath('/pos');
    revalidatePath('/storefront');
    return { ok: true, ...res };
  } catch (e) {
    return { error: (e as Error).message };
  }
}
