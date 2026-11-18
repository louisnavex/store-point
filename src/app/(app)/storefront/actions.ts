'use server';

import { z } from 'zod';
import { revalidatePath } from 'next/cache';
import type { IronSession } from 'iron-session';
import { activeRolesFor, requireUser } from '@/lib/auth/guards';
import type { SessionData } from '@/lib/auth/session';
import { can, Permission, type PermissionKey } from '@/lib/rbac';
import type { Role } from '@/lib/types';
import { storefrontRepo } from '@/lib/db/repositories/storefront.repo';
import { auditRepo } from '@/lib/db/repositories/audit.repo';

type ActionResult = { ok: true } | { error: string };

async function authorize(
  storeId: string,
  permission: PermissionKey,
): Promise<{ error: string } | { session: IronSession<SessionData>; roles: Role[] }> {
  const session = await requireUser();
  if (!session.userId) return { error: 'Unauthorized' };
  if (!session.activeStoreId || session.activeStoreId !== storeId) {
    return { error: 'Not allowed for this store.' };
  }
  const roles = await activeRolesFor(session, storeId);
  if (!roles) return { error: 'Not a member of this store.' };
  if (!can(roles, permission)) return { error: 'You do not have permission for storefront settings.' };
  return { session, roles };
}

const hexColor = z.string().regex(/^#([0-9a-fA-F]{6})$/, 'Use a hex colour like #0ea5e9');
const nonNegativeInt = z.coerce.number().int().nonnegative();
const cents = z.coerce.number().int().nonnegative().max(100_000_000);

const inputSchema = z.object({
  slug: z.string().trim().min(2).max(48),
  status: z.enum(['draft', 'live', 'paused']),
  domain: z.string().trim().max(255).nullable().optional().default(null),
  domainStatus: z.enum(['unverified', 'pending', 'verified']),
  theme: z.object({
    mode: z.enum(['light', 'dark']),
    accent: hexColor,
    font: z.enum(['sans', 'serif', 'mono']),
    layout: z.enum(['grid', 'list']),
    heroHeadline: z.string().trim().max(120).default(''),
    heroSubhead: z.string().trim().max(240).default(''),
    bannerText: z.string().trim().max(160).default(''),
  }),
  branding: z.object({
    displayName: z.string().trim().min(1).max(80),
    tagline: z.string().trim().max(160).default(''),
    logoDataUrl: z.string().max(400_000).default(''),
    whiteLabel: z.coerce.number().int().min(0).max(1),
    footerText: z.string().trim().max(240).default(''),
    supportEmail: z.string().trim().max(160).default(''),
    supportPhone: z.string().trim().max(60).default(''),
  }),
  payment: z.object({
    mode: z.enum(['online', 'manual']),
    currency: z.string().trim().min(1).max(8),
    merchantId: z.string().trim().max(120).default(''),
    publicKey: z.string().trim().max(200).default(''),
    providerPreference: z.enum(['', 'paystack', 'flutterwave', 'korapay', 'hyperswitch']).default(''),
  }),
  shipping: z.object({
    deliveryEnabled: z.coerce.number().int().min(0).max(1),
    pickupEnabled: z.coerce.number().int().min(0).max(1),
    flatRateCents: cents,
    freeDeliveryOverCents: cents,
    note: z.string().trim().max(240).default(''),
  }),
  seo: z.object({
    title: z.string().trim().max(80).default(''),
    description: z.string().trim().max(200).default(''),
  }),
});

function refreshStorefront() {
  revalidatePath('/storefront');
  revalidatePath('/', 'layout');
}

export async function saveStorefront(storeId: string, input: unknown): Promise<ActionResult> {
  const auth = await authorize(storeId, Permission.StorefrontManage);
  if ('error' in auth) return { error: auth.error };
  const parsed = inputSchema.safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  try {
    // A live status never implies domain verification: the storefront remains
    // reachable at /s/<slug> until DNS ownership is confirmed explicitly.
    const storefront = storefrontRepo.update(storeId, {
      slug: parsed.data.slug,
      status: parsed.data.status,
      domain: parsed.data.domain,
      domainStatus: parsed.data.domainStatus,
      theme: parsed.data.theme,
      branding: {
        ...parsed.data.branding,
        whiteLabel: parsed.data.branding.whiteLabel === 1 ? 1 : 0,
      },
      payment: parsed.data.payment,
      shipping: {
        ...parsed.data.shipping,
        deliveryEnabled: parsed.data.shipping.deliveryEnabled === 1 ? 1 : 0,
        pickupEnabled: parsed.data.shipping.pickupEnabled === 1 ? 1 : 0,
      },
      seo: parsed.data.seo,
    });
    auditRepo.record({
      storeId,
      actorId: auth.session.userId,
      actorEmail: auth.session.email ?? null,
      action: 'storefront.settings',
      entityType: 'Storefront',
      entityId: storefront.id,
      metadata: {
        slug: storefront.slug,
        status: storefront.status,
        domain: storefront.domain,
        domainStatus: storefront.domainStatus,
        paymentMode: parsed.data.payment.mode,
        whiteLabel: parsed.data.branding.whiteLabel,
      },
    });
    refreshStorefront();
    return { ok: true };
  } catch (error) {
    return { error: (error as Error).message };
  }
}

export async function setStorefrontStatus(
  storeId: string,
  status: 'draft' | 'live' | 'paused',
): Promise<ActionResult> {
  const auth = await authorize(storeId, Permission.StorefrontManage);
  if ('error' in auth) return { error: auth.error };
  const parsed = z.enum(['draft', 'live', 'paused']).safeParse(status);
  if (!parsed.success) return { error: 'Invalid status.' };
  try {
    const storefront = storefrontRepo.update(storeId, { status: parsed.data });
    auditRepo.record({
      storeId,
      actorId: auth.session.userId,
      actorEmail: auth.session.email ?? null,
      action: 'storefront.status',
      entityType: 'Storefront',
      entityId: storefront.id,
      metadata: { status: storefront.status },
    });
    refreshStorefront();
    return { ok: true };
  } catch (error) {
    return { error: (error as Error).message };
  }
}

export async function setDomainVerification(
  storeId: string,
  domainStatus: 'unverified' | 'pending' | 'verified',
): Promise<ActionResult> {
  const auth = await authorize(storeId, Permission.StorefrontManage);
  if ('error' in auth) return { error: auth.error };
  const parsed = z.enum(['unverified', 'pending', 'verified']).safeParse(domainStatus);
  if (!parsed.success) return { error: 'Invalid domain status.' };
  try {
    const storefront = storefrontRepo.byStoreId(storeId);
    if (!storefront) return { error: 'Storefront not found.' };
    if (!storefront.domain) return { error: 'Add a domain before verifying it.' };
    storefrontRepo.update(storeId, { domainStatus: parsed.data });
    auditRepo.record({
      storeId,
      actorId: auth.session.userId,
      actorEmail: auth.session.email ?? null,
      action: 'storefront.settings',
      entityType: 'Storefront',
      entityId: storefront.id,
      metadata: { domain: storefront.domain, domainStatus: parsed.data },
    });
    refreshStorefront();
    return { ok: true };
  } catch (error) {
    return { error: (error as Error).message };
  }
}

export async function setProductOnline(
  storeId: string,
  productId: string,
  published: boolean,
): Promise<ActionResult> {
  const auth = await authorize(storeId, Permission.StorefrontManage);
  if ('error' in auth) return { error: auth.error };
  const parsed = z
    .object({ productId: z.string().min(1), published: z.boolean() })
    .safeParse({ productId, published });
  if (!parsed.success) return { error: 'Invalid product selection.' };
  try {
    const product = storefrontRepo.setProductPublished(storeId, parsed.data.productId, parsed.data.published);
    if (!product) return { error: 'Product not found.' };
    auditRepo.record({
      storeId,
      actorId: auth.session.userId,
      actorEmail: auth.session.email ?? null,
      action: 'storefront.product_publish',
      entityType: 'Product',
      entityId: product.id,
      metadata: { sku: product.sku, published: parsed.data.published },
    });
    refreshStorefront();
    revalidatePath('/products');
    return { ok: true };
  } catch (error) {
    return { error: (error as Error).message };
  }
}

export async function markStorefrontOrderPaid(storeId: string, orderId: string): Promise<ActionResult> {
  const auth = await authorize(storeId, Permission.StorefrontManage);
  if ('error' in auth) return { error: auth.error };
  const parsed = z.string().min(1).safeParse(orderId);
  if (!parsed.success) return { error: 'Missing order.' };
  try {
    const order = storefrontRepo.orderById(storeId, parsed.data);
    if (!order) return { error: 'Order not found.' };
    const paid = storefrontRepo.markPaid({ orderId: order.id, actorId: auth.session.userId });
    auditRepo.record({
      storeId,
      actorId: auth.session.userId,
      actorEmail: auth.session.email ?? null,
      action: 'storefront.order_paid',
      entityType: 'StorefrontOrder',
      entityId: paid.id,
      metadata: { number: paid.number, totalCents: paid.totalCents, saleId: paid.saleId },
    });
    refreshStorefront();
    revalidatePath('/sales');
    revalidatePath('/finance');
    revalidatePath('/dashboard');
    return { ok: true };
  } catch (error) {
    return { error: (error as Error).message };
  }
}

export async function cancelStorefrontOrder(storeId: string, orderId: string): Promise<ActionResult> {
  const auth = await authorize(storeId, Permission.StorefrontManage);
  if ('error' in auth) return { error: auth.error };
  const parsed = z.string().min(1).safeParse(orderId);
  if (!parsed.success) return { error: 'Missing order.' };
  try {
    const order = storefrontRepo.cancelOrder(storeId, parsed.data);
    auditRepo.record({
      storeId,
      actorId: auth.session.userId,
      actorEmail: auth.session.email ?? null,
      action: 'storefront.order_cancel',
      entityType: 'StorefrontOrder',
      entityId: order.id,
      metadata: { number: order.number },
    });
    refreshStorefront();
    return { ok: true };
  } catch (error) {
    return { error: (error as Error).message };
  }
}
