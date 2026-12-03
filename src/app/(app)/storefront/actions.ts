'use server';

import { z } from 'zod';
import { revalidatePath } from 'next/cache';
import type { IronSession } from 'iron-session';
import { activeRolesFor, requireUser } from '@/lib/auth/guards';
import type { SessionData } from '@/lib/auth/session';
import { can, Permission, type PermissionKey } from '@/lib/rbac';
import type { Role } from '@/lib/types';
import { storefrontRepo } from '@/lib/db/repositories/storefront.repo';
import { messagingRepo } from '@/lib/db/repositories/messaging.repo';
import { auditRepo } from '@/lib/db/repositories/audit.repo';
import { checkDomainTxt } from '@/lib/storefront/domain-verification';

type ActionResult = { ok: true } | { error: string };

async function authorize(
  storeId: string,
  permission: PermissionKey,
  deniedMessage = 'You do not have permission for this storefront action.',
): Promise<{ error: string } | { session: IronSession<SessionData>; roles: Role[] }> {
  const session = await requireUser();
  if (!session.userId) return { error: 'Unauthorized' };
  if (!session.activeStoreId || session.activeStoreId !== storeId) {
    return { error: 'Not allowed for this store.' };
  }
  const roles = await activeRolesFor(session, storeId);
  if (!roles) return { error: 'Not a member of this store.' };
  if (!can(roles, permission)) return { error: deniedMessage };
  return { session, roles };
}

const hexColor = z.string().regex(/^#([0-9a-fA-F]{6})$/, 'Use a hex colour like #0ea5e9');
const nonNegativeInt = z.coerce.number().int().nonnegative();
const cents = z.coerce.number().int().nonnegative().max(100_000_000);

const mediaUrlOrEmpty = z
  .string()
  .max(400_000)
  .default('')
  .refine(
    (value) =>
      value === '' ||
      /^\/api\/storefront\/media\/[a-zA-Z0-9_-]+$/.test(value) ||
      /^data:image\/(png|jpe?g|webp|gif);base64,/.test(value) ||
      /^https:\/\//i.test(value),
    'Use an uploaded image (PNG, JPEG, WebP, or GIF) or HTTPS URL.',
  );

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
    heroImageUrl: mediaUrlOrEmpty,
    bannerText: z.string().trim().max(160).default(''),
  }),
  branding: z.object({
    displayName: z.string().trim().min(1).max(80),
    tagline: z.string().trim().max(160).default(''),
    logoDataUrl: mediaUrlOrEmpty,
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
    inventoryHoldMinutes: z.coerce.number().int().min(1).max(240).default(30),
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

/**
 * Verify domain ownership through DNS. The token is issued when the domain is
 * first saved and published at `_storepoint-challenge.<domain>`; only a TXT
 * lookup that matches the stored token can mark the domain verified.
 */
export async function verifyDomainDns(
  storeId: string,
): Promise<{ ok: true; verified: boolean; message: string; domainStatus: string } | { error: string }> {
  const auth = await authorize(storeId, Permission.StorefrontManage);
  if ('error' in auth) return { error: auth.error };
  try {
    // Backfills a token for storefronts that had a domain before this feature.
    const storefront = storefrontRepo.ensureForStore(storeId, auth.session.userId!);
    if (!storefront.domain) return { error: 'Add a custom domain before verifying it.' };
    const result = await checkDomainTxt(storefront.domain, storefront.domainVerificationToken);
    const next = storefrontRepo.recordDomainCheck(storeId, result.verified);
    auditRepo.record({
      storeId,
      actorId: auth.session.userId,
      actorEmail: auth.session.email ?? null,
      action: 'storefront.settings',
      entityType: 'Storefront',
      entityId: next.id,
      metadata: {
        domain: next.domain,
        domainStatus: next.domainStatus,
        verified: result.verified,
        foundRecords: result.found.slice(0, 5),
      },
    });
    refreshStorefront();
    return {
      ok: true,
      verified: result.verified,
      domainStatus: next.domainStatus,
      message: result.verified
        ? 'Domain verified. The storefront will serve traffic on this hostname.'
        : (result.error ?? 'The TXT record does not match yet.'),
    };
  } catch (error) {
    return { error: (error as Error).message };
  }
}

export async function saveStorefrontProduct(
  storeId: string,
  productId: string,
  input: { onlinePriceCents: number | null; onlineCompareAtCents?: number | null; images: string[] },
): Promise<ActionResult> {
  const auth = await authorize(
    storeId,
    Permission.StorefrontProductsManage,
    'You do not have permission to manage storefront products.',
  );
  if ('error' in auth) return { error: auth.error };
  const imageSchema = z
    .string()
    .max(400_000, 'Image URL or payload is too large.')
    .refine(
      (value) =>
        /^\/api\/storefront\/media\/[a-zA-Z0-9_-]+$/.test(value) ||
        /^data:image\/(png|jpe?g|webp|gif);base64,/.test(value) ||
        /^https:\/\//i.test(value),
      'Images must be uploaded PNG, JPEG, WebP, or GIF photos.',
    );
  const parsed = z
    .object({
      productId: z.string().min(1),
      onlinePriceCents: z.union([z.null(), z.coerce.number().int().nonnegative().max(100_000_000)]),
      onlineCompareAtCents: z
        .union([z.undefined(), z.null(), z.coerce.number().int().nonnegative().max(100_000_000)])
        .optional(),
      images: z.array(imageSchema).max(6, 'Use up to 6 images per product.'),
    })
    .safeParse({ productId, ...input });
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  try {
    const product = storefrontRepo.updateStorefrontProduct(storeId, parsed.data.productId, {
      onlinePriceCents: parsed.data.onlinePriceCents,
      onlineCompareAtCents:
        parsed.data.onlineCompareAtCents === undefined ? undefined : parsed.data.onlineCompareAtCents,
      images: parsed.data.images,
    });
    if (!product) return { error: 'Product not found.' };
    auditRepo.record({
      storeId,
      actorId: auth.session.userId,
      actorEmail: auth.session.email ?? null,
      action: 'storefront.product_publish',
      entityType: 'Product',
      entityId: product.id,
      metadata: {
        sku: product.sku,
        onlinePriceCents: product.onlinePriceCents,
        onlineCompareAtCents: product.onlineCompareAtCents ?? null,
        imageCount: parsed.data.images.length,
      },
    });
    refreshStorefront();
    revalidatePath('/products');
    return { ok: true };
  } catch (error) {
    return { error: (error as Error).message };
  }
}

export async function fulfillStorefrontOrder(
  storeId: string,
  orderId: string,
  input: { trackingNumber?: string; trackingUrl?: string },
): Promise<ActionResult> {
  const auth = await authorize(
    storeId,
    Permission.StorefrontOrdersManage,
    'You do not have permission to fulfill storefront orders.',
  );
  if ('error' in auth) return { error: auth.error };
  const parsed = z
    .object({
      orderId: z.string().min(1),
      trackingNumber: z.string().trim().max(80).optional().default(''),
      trackingUrl: z
        .union([
          z.literal(''),
          z
            .string()
            .trim()
            .url('Enter a valid tracking URL.')
            .max(500)
            .refine(
              (value) => /^https?:\/\//i.test(value),
              'Tracking URL must start with http:// or https://.',
            ),
        ])
        .optional()
        .default(''),
    })
    .safeParse({ orderId, ...input });
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  try {
    const order = storefrontRepo.fulfillOrder(storeId, parsed.data.orderId, {
      trackingNumber: parsed.data.trackingNumber,
      trackingUrl: parsed.data.trackingUrl,
    });
    auditRepo.record({
      storeId,
      actorId: auth.session.userId,
      actorEmail: auth.session.email ?? null,
      action: 'storefront.order_fulfilled',
      entityType: 'StorefrontOrder',
      entityId: order.id,
      metadata: {
        number: order.number,
        trackingNumber: order.trackingNumber,
        trackingUrl: order.trackingUrl,
      },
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
  const auth = await authorize(
    storeId,
    Permission.StorefrontProductsManage,
    'You do not have permission to publish or hide storefront products.',
  );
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

export async function setProductFeatured(
  storeId: string,
  productId: string,
  featured: boolean,
): Promise<ActionResult> {
  const auth = await authorize(
    storeId,
    Permission.StorefrontProductsManage,
    'You do not have permission to feature storefront products.',
  );
  if ('error' in auth) return { error: auth.error };
  const parsed = z
    .object({ productId: z.string().min(1), featured: z.boolean() })
    .safeParse({ productId, featured });
  if (!parsed.success) return { error: 'Invalid product selection.' };
  try {
    const product = storefrontRepo.setProductFeatured(storeId, parsed.data.productId, parsed.data.featured);
    if (!product) return { error: 'Product not found.' };
    auditRepo.record({
      storeId,
      actorId: auth.session.userId,
      actorEmail: auth.session.email ?? null,
      action: 'storefront.product_publish',
      entityType: 'Product',
      entityId: product.id,
      metadata: { sku: product.sku, featured: parsed.data.featured },
    });
    refreshStorefront();
    revalidatePath('/products');
    return { ok: true };
  } catch (error) {
    return { error: (error as Error).message };
  }
}

export async function markStorefrontOrderPaid(storeId: string, orderId: string): Promise<ActionResult> {
  const auth = await authorize(
    storeId,
    Permission.StorefrontOrdersManage,
    'You do not have permission to confirm storefront order payments.',
  );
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
    revalidatePath('/customers');
    revalidatePath('/finance');
    revalidatePath('/dashboard');
    return { ok: true };
  } catch (error) {
    return { error: (error as Error).message };
  }
}

export async function cancelStorefrontOrder(storeId: string, orderId: string): Promise<ActionResult> {
  const auth = await authorize(
    storeId,
    Permission.StorefrontOrdersManage,
    'You do not have permission to cancel storefront orders.',
  );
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

export async function createStorefrontCoupon(
  storeId: string,
  input: {
    code: string;
    description?: string;
    discountType: 'percent' | 'fixed';
    discountValue: number;
    minOrderCents?: number;
    maxUses?: number | null;
    expiresAt?: string | null;
  },
): Promise<ActionResult> {
  const auth = await authorize(
    storeId,
    Permission.StorefrontPromotionsManage,
    'You do not have permission to create storefront promo codes.',
  );
  if ('error' in auth) return { error: auth.error };
  const parsed = z
    .object({
      code: z.string().trim().min(2, 'Enter a code (2–32 characters).').max(32),
      description: z.string().trim().max(160).optional().default(''),
      discountType: z.enum(['percent', 'fixed']),
      discountValue: z.coerce.number().int().positive(),
      minOrderCents: z.coerce.number().int().nonnegative().max(100_000_000).optional().default(0),
      maxUses: z.union([z.null(), z.coerce.number().int().positive().max(1_000_000)]).optional().default(null),
      expiresAt: z.union([z.null(), z.string().trim().max(64)]).optional().default(null),
    })
    .safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0].message };

  try {
    const storefront = storefrontRepo.ensureForStore(storeId, auth.session.userId!);
    let normalizedExpiresAt: string | null = null;
    if (parsed.data.expiresAt) {
      const dt = new Date(parsed.data.expiresAt);
      if (Number.isNaN(dt.getTime())) return { error: 'Enter a valid expiration date.' };
      // Set end of day if a plain YYYY-MM-DD date string was submitted.
      if (/^\d{4}-\d{2}-\d{2}$/.test(parsed.data.expiresAt)) {
        dt.setUTCHours(23, 59, 59, 999);
      }
      normalizedExpiresAt = dt.toISOString();
    }
    const coupon = storefrontRepo.createCoupon(storeId, storefront.id, {
      code: parsed.data.code,
      description: parsed.data.description,
      discountType: parsed.data.discountType,
      discountValue: parsed.data.discountValue,
      minOrderCents: parsed.data.minOrderCents,
      maxUses: parsed.data.maxUses,
      expiresAt: normalizedExpiresAt,
    });
    auditRepo.record({
      storeId,
      actorId: auth.session.userId,
      actorEmail: auth.session.email ?? null,
      action: 'storefront.settings',
      entityType: 'StorefrontCoupon',
      entityId: coupon.id,
      metadata: {
        event: 'coupon_create',
        code: coupon.code,
        discountType: coupon.discountType,
        discountValue: coupon.discountValue,
      },
    });
    refreshStorefront();
    return { ok: true };
  } catch (error) {
    return { error: (error as Error).message };
  }
}

export async function toggleStorefrontCoupon(
  storeId: string,
  couponId: string,
  active: boolean,
): Promise<ActionResult> {
  const auth = await authorize(
    storeId,
    Permission.StorefrontPromotionsManage,
    'You do not have permission to update storefront promo codes.',
  );
  if ('error' in auth) return { error: auth.error };
  const parsed = z.object({ couponId: z.string().min(1), active: z.boolean() }).safeParse({ couponId, active });
  if (!parsed.success) return { error: 'Invalid promo code.' };
  const coupon = storefrontRepo.setCouponActive(storeId, parsed.data.couponId, parsed.data.active);
  if (!coupon) return { error: 'Promo code not found.' };
  auditRepo.record({
    storeId,
    actorId: auth.session.userId,
    actorEmail: auth.session.email ?? null,
    action: 'storefront.settings',
    entityType: 'StorefrontCoupon',
    entityId: coupon.id,
    metadata: { event: 'coupon_toggle', code: coupon.code, active: parsed.data.active },
  });
  refreshStorefront();
  return { ok: true };
}

export async function deleteStorefrontCoupon(storeId: string, couponId: string): Promise<ActionResult> {
  const auth = await authorize(
    storeId,
    Permission.StorefrontPromotionsManage,
    'You do not have permission to delete storefront promo codes.',
  );
  if ('error' in auth) return { error: auth.error };
  const parsed = z.string().min(1).safeParse(couponId);
  if (!parsed.success) return { error: 'Missing promo code.' };
  const ok = storefrontRepo.deleteCoupon(storeId, parsed.data);
  if (!ok) return { error: 'Promo code not found.' };
  auditRepo.record({
    storeId,
    actorId: auth.session.userId,
    actorEmail: auth.session.email ?? null,
    action: 'storefront.settings',
    entityType: 'StorefrontCoupon',
    entityId: parsed.data,
    metadata: { event: 'coupon_delete' },
  });
  refreshStorefront();
  return { ok: true };
}

export async function updateContactStatusAction(
  storeId: string,
  contactId: string,
  status: 'unread' | 'read' | 'replied',
): Promise<ActionResult> {
  const auth = await authorize(
    storeId,
    Permission.StorefrontInquiriesManage,
    'You do not have permission to update customer inquiries.',
  );
  if ('error' in auth) return { error: auth.error };
  const parsedId = z.string().min(1).safeParse(contactId);
  const parsedStatus = z.enum(['unread', 'read', 'replied']).safeParse(status);
  if (!parsedId.success || !parsedStatus.success) return { error: 'Invalid input.' };

  try {
    const updated = storefrontRepo.updateContactStatus(storeId, parsedId.data, parsedStatus.data);
    if (!updated) return { error: 'Inquiry not found.' };
    auditRepo.record({
      storeId,
      actorId: auth.session.userId,
      actorEmail: auth.session.email ?? null,
      action: 'storefront.inquiry_status',
      entityType: 'StorefrontContact',
      entityId: updated.id,
      metadata: { status: updated.status },
    });
    refreshStorefront();
    return { ok: true };
  } catch (e) {
    return { error: (e as Error).message };
  }
}

export async function deleteContactAction(storeId: string, contactId: string): Promise<ActionResult> {
  const auth = await authorize(
    storeId,
    Permission.StorefrontInquiriesDelete,
    'You do not have permission to delete customer inquiries.',
  );
  if ('error' in auth) return { error: auth.error };
  const parsedId = z.string().min(1).safeParse(contactId);
  if (!parsedId.success) return { error: 'Invalid inquiry.' };

  try {
    const deleted = storefrontRepo.deleteContact(storeId, parsedId.data);
    if (!deleted) return { error: 'Inquiry not found.' };
    auditRepo.record({
      storeId,
      actorId: auth.session.userId,
      actorEmail: auth.session.email ?? null,
      action: 'storefront.inquiry_delete',
      entityType: 'StorefrontContact',
      entityId: deleted.id,
      metadata: {
        customerEmail: deleted.customerEmail,
        subject: deleted.subject,
        status: deleted.status,
      },
    });
    refreshStorefront();
    return { ok: true };
  } catch (e) {
    return { error: (e as Error).message };
  }
}

export async function replyToContactAction(
  storeId: string,
  input: { contactId: string; replyNote: string; shareToGeneral?: boolean },
): Promise<ActionResult> {
  const auth = await authorize(
    storeId,
    Permission.StorefrontInquiriesManage,
    'You do not have permission to reply to customer inquiries.',
  );
  if ('error' in auth) return { error: auth.error };

  const parsed = z
    .object({
      contactId: z.string().min(1),
      replyNote: z.string().trim().min(2, 'Enter a reply message.').max(2000),
      shareToGeneral: z.boolean().optional().default(false),
    })
    .safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0].message };

  if (parsed.data.shareToGeneral && !can(auth.roles, Permission.MessagingWrite)) {
    return { error: 'You do not have permission to post to team chat.' };
  }

  try {
    const updated = storefrontRepo.replyToContact(
      storeId,
      parsed.data.contactId,
      auth.session.userId!,
      parsed.data.replyNote,
    );
    if (!updated) return { error: 'Inquiry not found.' };

    let sharedChannelSlug: string | null = null;
    if (parsed.data.shareToGeneral) {
      const channels = messagingRepo.ensureDefaultChannels(storeId, auth.session.userId!);
      const general =
        channels.find((c) => c.slug === 'general') ??
        channels.find((c) => c.kind === 'general') ??
        channels[0];
      if (general) {
        const subjectLine = updated.subject ? `Subject: ${updated.subject}\n` : '';
        const body = `Customer inquiry reply — ${updated.customerName} (${updated.customerEmail})\n${subjectLine}Reply: ${parsed.data.replyNote}`;
        messagingRepo.createMessage({
          storeId,
          channelId: general.id,
          authorId: auth.session.userId!,
          body,
        });
        sharedChannelSlug = general.slug;
      }
    }

    auditRepo.record({
      storeId,
      actorId: auth.session.userId,
      actorEmail: auth.session.email ?? null,
      action: 'storefront.inquiry_reply',
      entityType: 'StorefrontContact',
      entityId: updated.id,
      metadata: {
        customerEmail: updated.customerEmail,
        sharedToChat: sharedChannelSlug,
      },
    });
    refreshStorefront();
    revalidatePath('/messages');
    return { ok: true };
  } catch (e) {
    return { error: (e as Error).message };
  }
}


