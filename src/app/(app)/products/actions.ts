'use server';
import { z } from 'zod';
import { revalidatePath } from 'next/cache';
import { productsRepo } from '@/lib/db/repositories/products.repo';
import { categoriesRepo } from '@/lib/db/repositories/categories.repo';
import { auditRepo } from '@/lib/db/repositories/audit.repo';
import { activeRolesFor, requireUser } from '@/lib/auth/guards';
import { can } from '@/lib/rbac';
import { Permission } from '@/lib/rbac';

const baseSchema = {
  sku: z.string().min(1).max(40),
  name: z.string().min(1).max(120),
  description: z.string().max(500).optional().default(''),
  categoryId: z.string().trim().max(60).nullish().transform((value) => value || null),
  costCents: z.coerce.number().int().nonnegative(),
  sellCents: z.coerce.number().int().nonnegative(),
  stockQty: z.coerce.number().int().nonnegative(),
  lowStockThreshold: z.coerce.number().int().nonnegative().default(5),
  active: z
    .union([z.literal('true'), z.literal('false'), z.literal('on'), z.literal('off')])
    .default('true')
    .transform((v) => v === 'true' || v === 'on'),
  trackStock: z
    .union([z.literal('true'), z.literal('false'), z.literal('on'), z.literal('off')])
    .default('true')
    .transform((v) => v === 'true' || v === 'on'),
};

const productImageUrlSchema = z
  .string()
  .max(400_000, 'Image URL or payload is too large.')
  .refine(
    (value) =>
      /^\/api\/storefront\/media\/[a-zA-Z0-9_-]+$/.test(value) ||
      /^data:image\/(png|jpe?g|webp|gif);base64,/.test(value) ||
      /^https:\/\//i.test(value),
    'Images must be uploaded photos or valid HTTPS image URLs.',
  );

function parseImagesField(raw: FormDataEntryValue | null): string[] | undefined {
  if (raw === null) return undefined;
  const str = String(raw).trim();
  if (!str) return [];
  const parsedJson = JSON.parse(str) as unknown;
  const checked = z.array(productImageUrlSchema).max(6, 'Use up to 6 images per product.').safeParse(parsedJson);
  if (!checked.success) throw new Error(checked.error.issues[0].message);
  return checked.data;
}

const variantInputSchema = z.object({
  id: z.string().min(1).optional(),
  sku: z.string().trim().min(1, 'Variant SKU is required.').max(40),
  name: z.string().trim().min(1, 'Variant name is required.').max(120),
  priceDeltaCents: z.number().int().min(-100_000_000).max(100_000_000),
  stockQty: z.number().int().nonnegative(),
  active: z.boolean().default(true),
});

function parseVariantsField(raw: FormDataEntryValue | null) {
  if (raw === null) return undefined;
  const str = String(raw).trim();
  if (!str) return [];
  const parsedJson = JSON.parse(str) as unknown;
  const checked = z
    .array(variantInputSchema)
    .max(50, 'Up to 50 variants per product.')
    .safeParse(parsedJson);
  if (!checked.success) throw new Error(checked.error.issues[0].message);
  return checked.data;
}

function resolveCategoryId(storeId: string, raw: string | null): string | null {
  if (!raw) return null;
  const category = categoriesRepo.byId(storeId, raw);
  if (!category) throw new Error('Choose a category that belongs to this store.');
  return category.id;
}

export async function createCategory(storeId: string, fd: FormData) {
  const session = await requireUser();
  if (!session.userId || !session.activeStoreId) return { error: 'Unauthorized' };
  if (session.activeStoreId !== storeId) return { error: 'Not allowed' };
  const roles = await activeRolesFor(session, storeId);
  if (!can(roles, Permission.ProductsWrite)) return { error: 'Not allowed' };

  const parsed = z.object({
    name: z.string().trim().min(1, 'Category name is required.').max(60),
    description: z.string().trim().max(200).optional().default(''),
    parentId: z.string().trim().max(60).nullish().transform((v) => v || null),
  }).safeParse({
    name: fd.get('name'),
    description: fd.get('description') ?? '',
    parentId: fd.get('parentId'),
  });
  if (!parsed.success) return { error: parsed.error.issues[0].message };

  try {
    const category = categoriesRepo.create(storeId, {
      name: parsed.data.name,
      description: parsed.data.description,
      parentId: parsed.data.parentId,
    });
    auditRepo.record({
      storeId,
      actorId: session.userId,
      actorEmail: session.email ?? null,
      action: 'product.category_create',
      entityType: 'ProductCategory',
      entityId: category.id,
      metadata: { name: category.name, parentId: category.parentId },
    });
    revalidatePath('/products');
    revalidatePath('/storefront');
    revalidatePath('/pos');
    return { ok: true, id: category.id, name: category.name };
  } catch (e) {
    return { error: (e as Error).message };
  }
}

export async function updateCategory(storeId: string, fd: FormData) {
  const session = await requireUser();
  if (!session.userId || !session.activeStoreId) return { error: 'Unauthorized' };
  if (session.activeStoreId !== storeId) return { error: 'Not allowed' };
  const roles = await activeRolesFor(session, storeId);
  if (!can(roles, Permission.ProductsWrite)) return { error: 'Not allowed' };

  const parsed = z
    .object({
      id: z.string().min(1),
      name: z.string().trim().min(1, 'Category name is required.').max(60),
      description: z.string().trim().max(200).optional().default(''),
      parentId: z.string().trim().max(60).nullish().transform((v) => v || null),
    })
    .safeParse({
      id: fd.get('id'),
      name: fd.get('name'),
      description: fd.get('description') ?? '',
      parentId: fd.get('parentId'),
    });
  if (!parsed.success) return { error: parsed.error.issues[0].message };

  try {
    const category = categoriesRepo.update(storeId, parsed.data.id, {
      name: parsed.data.name,
      description: parsed.data.description,
      parentId: parsed.data.parentId,
    });
    if (!category) return { error: 'Category not found.' };
    auditRepo.record({
      storeId,
      actorId: session.userId,
      actorEmail: session.email ?? null,
      action: 'product.category_update',
      entityType: 'ProductCategory',
      entityId: category.id,
      metadata: { name: category.name, parentId: category.parentId },
    });
    revalidatePath('/products');
    revalidatePath('/storefront');
    revalidatePath('/pos');
    return { ok: true, id: category.id, name: category.name };
  } catch (e) {
    return { error: (e as Error).message };
  }
}

export async function deleteCategory(storeId: string, categoryId: string) {
  const session = await requireUser();
  if (!session.userId || !session.activeStoreId) return { error: 'Unauthorized' };
  if (session.activeStoreId !== storeId) return { error: 'Not allowed' };
  const roles = await activeRolesFor(session, storeId);
  if (!can(roles, Permission.ProductsWrite)) return { error: 'Not allowed' };

  const parsedId = z.string().min(1).safeParse(categoryId);
  if (!parsedId.success) return { error: 'Invalid category ID.' };

  const existing = categoriesRepo.byId(storeId, parsedId.data);
  if (!existing) return { error: 'Category not found.' };

  try {
    const ok = categoriesRepo.softDelete(storeId, parsedId.data);
    if (!ok) return { error: 'Category not found.' };
    auditRepo.record({
      storeId,
      actorId: session.userId,
      actorEmail: session.email ?? null,
      action: 'product.category_delete',
      entityType: 'ProductCategory',
      entityId: parsedId.data,
      metadata: { name: existing.name },
    });
    revalidatePath('/products');
    revalidatePath('/storefront');
    revalidatePath('/pos');
    return { ok: true };
  } catch (e) {
    return { error: (e as Error).message };
  }
}

export async function createProduct(storeId: string, fd: FormData) {
  const session = await requireUser();
  if (!session.userId || !session.activeStoreId) return { error: 'Unauthorized' };
  if (session.activeStoreId !== storeId) return { error: 'Not allowed' };
  const roles = await activeRolesFor(session, storeId);
  if (!can(roles, Permission.ProductsWrite)) return { error: 'Not allowed' };

  const schema = z.object(baseSchema);
  const parsed = schema.safeParse({
    sku: fd.get('sku'),
    name: fd.get('name'),
    description: fd.get('description') ?? '',
    categoryId: fd.get('categoryId'),
    costCents: fd.get('costCents'),
    sellCents: fd.get('sellCents'),
    stockQty: fd.get('stockQty'),
    lowStockThreshold: fd.get('lowStockThreshold') ?? '5',
    active: fd.get('active') ?? 'true',
    trackStock: fd.get('trackStock') ?? 'true',
  });
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  try {
    const images = parseImagesField(fd.get('imagesJson'));
    const variants = parseVariantsField(fd.get('variantsJson'));
    const p = productsRepo.create(storeId, {
      sku: parsed.data.sku,
      name: parsed.data.name,
      description: parsed.data.description,
      categoryId: resolveCategoryId(storeId, parsed.data.categoryId),
      costCents: can(roles, Permission.ProductsReadCost) ? parsed.data.costCents : 0,
      sellCents: parsed.data.sellCents,
      stockQty: parsed.data.trackStock ? parsed.data.stockQty : 0,
      lowStockThreshold: parsed.data.trackStock ? parsed.data.lowStockThreshold : 0,
      active: parsed.data.active,
      trackStock: parsed.data.trackStock,
      images,
    });
    if (variants && variants.length > 0) {
      productsRepo.saveVariantsForProduct(storeId, p.id, variants);
    }
    auditRepo.record({
      storeId,
      actorId: session.userId,
      actorEmail: session.email ?? null,
      action: 'product.create',
      entityType: 'Product',
      entityId: p.id,
      metadata: {
        sku: p.sku,
        name: p.name,
        categoryId: p.categoryId,
        costCents: p.costCents,
        sellCents: p.sellCents,
        variantCount: variants?.length ?? 0,
      },
    });
    revalidatePath('/products');
    revalidatePath('/pos');
    revalidatePath('/storefront');
    return { ok: true, id: p.id };
  } catch (e) {
    return { error: (e as Error).message };
  }
}

export async function updateProduct(storeId: string, fd: FormData) {
  const session = await requireUser();
  if (!session.userId) return { error: 'Unauthorized' };
  if (session.activeStoreId !== storeId) return { error: 'Not allowed' };
  const roles = await activeRolesFor(session, storeId);
  if (!can(roles, Permission.ProductsWrite)) return { error: 'Not allowed' };

  const schema = z.object({ id: z.string().min(1), ...baseSchema });
  const parsed = schema.safeParse({
    id: fd.get('id'),
    sku: fd.get('sku'),
    name: fd.get('name'),
    description: fd.get('description') ?? '',
    categoryId: fd.get('categoryId'),
    costCents: fd.get('costCents'),
    sellCents: fd.get('sellCents'),
    stockQty: fd.get('stockQty'),
    lowStockThreshold: fd.get('lowStockThreshold') ?? '5',
    active: fd.get('active') ?? 'true',
    trackStock: fd.get('trackStock') ?? 'true',
  });
  if (!parsed.success) return { error: parsed.error.issues[0].message };

  try {
    const before = productsRepo.byId(storeId, parsed.data.id);
    const images = parseImagesField(fd.get('imagesJson'));
    const variants = parseVariantsField(fd.get('variantsJson'));
    const nextCostCents = can(roles, Permission.ProductsReadCost) ? parsed.data.costCents : before?.costCents;
    const p = productsRepo.update(storeId, parsed.data.id, {
      sku: parsed.data.sku,
      name: parsed.data.name,
      description: parsed.data.description,
      categoryId: resolveCategoryId(storeId, parsed.data.categoryId),
      costCents: nextCostCents,
      sellCents: parsed.data.sellCents,
      // Stock is changed only through adjustStock so every movement has a reason and audit record.
      lowStockThreshold: parsed.data.trackStock ? parsed.data.lowStockThreshold : 0,
      active: parsed.data.active,
      trackStock: parsed.data.trackStock,
      images,
    });
    if (variants !== undefined) {
      productsRepo.saveVariantsForProduct(storeId, parsed.data.id, variants);
    }
    auditRepo.record({
      storeId,
      actorId: session.userId,
      actorEmail: session.email ?? null,
      action: 'product.update',
      entityType: 'Product',
      entityId: parsed.data.id,
      metadata: {
        sku: parsed.data.sku,
        name: parsed.data.name,
        categoryId: p?.categoryId ?? null,
        previousCategoryId: before?.categoryId ?? null,
        costBefore: before?.costCents ?? null,
        costAfter: p?.costCents ?? nextCostCents,
        sellBefore: before?.sellCents ?? null,
        sellAfter: parsed.data.sellCents,
        active: parsed.data.active,
      },
    });
    revalidatePath('/products');
    revalidatePath('/pos');
    revalidatePath('/storefront');
    revalidatePath('/', 'layout');
    revalidatePath(`/products/${parsed.data.id}/edit`);
    return { ok: true, id: parsed.data.id };
  } catch (e) {
    return { error: (e as Error).message };
  }
}

export async function saveProductImages(storeId: string, productId: string, images: string[]) {
  const session = await requireUser();
  if (!session.userId || !session.activeStoreId) return { error: 'Unauthorized' };
  if (session.activeStoreId !== storeId) return { error: 'Not allowed' };
  const roles = await activeRolesFor(session, storeId);
  if (!can(roles, Permission.ProductsWrite)) return { error: 'Not allowed' };

  const parsed = z
    .object({
      productId: z.string().min(1),
      images: z.array(productImageUrlSchema).max(6, 'Use up to 6 images per product.'),
    })
    .safeParse({ productId, images });
  if (!parsed.success) return { error: parsed.error.issues[0].message };

  const p = productsRepo.setOnlineImages(storeId, parsed.data.productId, parsed.data.images);
  if (!p) return { error: 'Product not found.' };
  auditRepo.record({
    storeId,
    actorId: session.userId,
    actorEmail: session.email ?? null,
    action: 'product.update',
    entityType: 'Product',
    entityId: p.id,
    metadata: { sku: p.sku, imageCount: parsed.data.images.length },
  });
  revalidatePath('/products');
  revalidatePath('/storefront');
  revalidatePath('/', 'layout');
  return { ok: true };
}

export async function deleteProduct(storeId: string, fd: FormData) {
  const session = await requireUser();
  if (!session.userId) return { error: 'Unauthorized' };
  if (session.activeStoreId !== storeId) return { error: 'Not allowed' };
  const roles = await activeRolesFor(session, storeId);
  if (!can(roles, Permission.ProductsWrite)) return { error: 'Not allowed' };
  const id = String(fd.get('id') || '');
  if (!id) return { error: 'Missing id' };
  const before = productsRepo.byId(storeId, id);
  productsRepo.softDelete(storeId, id);
  auditRepo.record({
    storeId,
    actorId: session.userId,
    actorEmail: session.email ?? null,
    action: 'product.delete',
    entityType: 'Product',
    entityId: id,
    metadata: { sku: before?.sku ?? null, name: before?.name ?? null },
  });
  revalidatePath('/products');
  return { ok: true };
}

export async function adjustStock(storeId: string, id: string, delta: number, reason: string) {
  const session = await requireUser();
  if (!session.userId || session.activeStoreId !== storeId) return { error: 'Unauthorized' };
  const roles = await activeRolesFor(session, storeId);
  if (!can(roles, Permission.StockAdjust)) return { error: 'Not allowed' };
  const parsed = z.object({
    id: z.string().min(1),
    delta: z.number().int().refine((value) => value !== 0, 'Adjustment cannot be zero.'),
    reason: z.string().trim().min(3).max(240),
  }).safeParse({ id, delta, reason });
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  try {
    productsRepo.adjustStock(storeId, parsed.data.id, parsed.data.delta, parsed.data.reason, session.userId);
    revalidatePath('/products');
    revalidatePath('/dashboard');
    return { ok: true };
  } catch (e) {
    return { error: (e as Error).message };
  }
}

const bulkImportRowSchema = z.object({
  sku: z.string().trim().min(1).max(40),
  name: z.string().trim().min(1).max(120),
  description: z.string().trim().max(500).optional(),
  categoryName: z.string().trim().max(60).optional(),
  costCents: z.number().int().nonnegative().optional(),
  sellCents: z.number().int().nonnegative(),
  stockQty: z.number().int().nonnegative().optional(),
  lowStockThreshold: z.number().int().nonnegative().optional(),
  active: z.boolean().optional(),
  trackStock: z.boolean().optional(),
});

export type BulkImportRowPayload = z.infer<typeof bulkImportRowSchema>;

export async function bulkImportProducts(storeId: string, rawRows: BulkImportRowPayload[]) {
  const session = await requireUser();
  if (!session.userId || session.activeStoreId !== storeId) return { error: 'Unauthorized' };
  const roles = await activeRolesFor(session, storeId);
  if (!can(roles, Permission.ProductsWrite)) return { error: 'Not allowed' };

  const parsed = z.array(bulkImportRowSchema).min(1).max(1000).safeParse(rawRows);
  if (!parsed.success) return { error: parsed.error.issues[0].message };

  try {
    const res = productsRepo.bulkUpsertCatalog(
      storeId,
      session.userId,
      session.email ?? null,
      parsed.data,
      can(roles, Permission.ProductsReadCost),
    );
    revalidatePath('/products');
    revalidatePath('/pos');
    revalidatePath('/storefront');
    revalidatePath('/dashboard');
    return { ok: true, ...res };
  } catch (e) {
    return { error: (e as Error).message };
  }
}

export async function submitStocktake(
  storeId: string,
  rawLines: Array<{ productId: string; countedQty: number }>,
  reason: string,
) {
  const session = await requireUser();
  if (!session.userId || session.activeStoreId !== storeId) return { error: 'Unauthorized' };
  const roles = await activeRolesFor(session, storeId);
  if (!can(roles, Permission.StockAdjust)) return { error: 'Not allowed' };

  const parsed = z
    .object({
      reason: z.string().trim().min(2, 'Enter a reason for the stocktake.').max(240),
      lines: z
        .array(
          z.object({
            productId: z.string().min(1),
            countedQty: z.number().int().nonnegative(),
          }),
        )
        .min(1, 'Adjust at least one item.'),
    })
    .safeParse({ lines: rawLines, reason });
  if (!parsed.success) return { error: parsed.error.issues[0].message };

  try {
    const res = productsRepo.batchStocktake(
      storeId,
      session.userId,
      session.email ?? null,
      parsed.data.lines,
      parsed.data.reason,
    );
    revalidatePath('/products');
    revalidatePath('/pos');
    revalidatePath('/dashboard');
    revalidatePath('/reports/cashup');
    return { ok: true, adjustedCount: res.adjustedCount, totalDelta: res.totalDelta };
  } catch (e) {
    return { error: (e as Error).message };
  }
}
