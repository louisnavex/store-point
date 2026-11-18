'use server';

import { headers } from 'next/headers';
import { z } from 'zod';
import { env } from '@/env';
import { storefrontRepo, storefrontConfig } from '@/lib/db/repositories/storefront.repo';
import { storesRepo } from '@/lib/db/repositories/stores.repo';
import { createOpenPayCharge, isOpenPayConfigured } from '@/lib/payments/openpay';
import { take } from '@/lib/auth/rate-limit';

type PlaceOrderResult =
  | { error: string }
  | { orderNumber: string; redirectUrl: string; paymentUrl?: string };

const schema = z.object({
  customerName: z.string().trim().min(2, 'Enter your full name.').max(120),
  customerEmail: z.string().trim().email('Enter a valid email address.').max(160),
  customerPhone: z.string().trim().max(60).optional().default(''),
  fulfillment: z.enum(['pickup', 'delivery']),
  shippingAddress: z.string().trim().max(300).optional().default(''),
  note: z.string().trim().max(500).optional().default(''),
  lines: z
    .array(
      z.object({
        productId: z.string().min(1),
        qty: z.coerce.number().int().positive().max(25),
      }),
    )
    .min(1, 'Your cart is empty.')
    .max(50),
  idempotencyKey: z.string().trim().min(8).max(120).optional(),
});

/**
 * Public checkout. This action is unauthenticated by design, so it validates
 * the live storefront, rate-limits per client, recomputes every price and
 * shipping charge server-side, and never trusts totals from the browser.
 */
export async function placeStorefrontOrder(
  slug: string,
  input: unknown,
): Promise<PlaceOrderResult> {
  const parsed = schema.safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0].message };

  const storefront = storefrontRepo.publicBySlug(slug);
  if (!storefront) return { error: 'This storefront is not open right now.' };
  const store = storesRepo.byId(storefront.storeId);
  if (!store) return { error: 'Store not found.' };

  const requestHeaders = await headers();
  const ip =
    requestHeaders.get('x-forwarded-for')?.split(',')[0]?.trim() ||
    requestHeaders.get('x-real-ip') ||
    'unknown';
  const limit = take(`storefront-order:${storefront.id}:${ip}`, {
    windowMs: 10 * 60_000,
    maxHits: 12,
  });
  if (!limit.allowed) {
    return { error: 'Too many orders from this connection. Please try again in a few minutes.' };
  }

  const config = storefrontConfig(storefront, store.name);
  if (config.payment.mode === 'online' && !isOpenPayConfigured()) {
    return { error: 'Online payment is not configured for this store yet.' };
  }

  let created: ReturnType<typeof storefrontRepo.createOrder>;
  try {
    created = storefrontRepo.createOrder({
      storefrontId: storefront.id,
      customerName: parsed.data.customerName,
      customerEmail: parsed.data.customerEmail,
      customerPhone: parsed.data.customerPhone,
      fulfillment: parsed.data.fulfillment,
      shippingAddress: parsed.data.shippingAddress,
      note: parsed.data.note,
      lines: parsed.data.lines,
      idempotencyKey: parsed.data.idempotencyKey ?? null,
    });
  } catch (error) {
    return { error: (error as Error).message };
  }

  const base = env().APP_URL.replace(/\/$/, '');
  const redirectUrl = `${base}/s/${storefront.slug}/orders/${created.order.number}`;

  if (created.order.status === 'paid') {
    return { orderNumber: created.order.number, redirectUrl };
  }
  if (created.order.status === 'cancelled') {
    return { error: 'This order was cancelled. Please start a new order.' };
  }

  if (config.payment.mode === 'online') {
    try {
      const charge = await createOpenPayCharge({
        amountCents: created.order.totalCents,
        currency: created.order.currency,
        email: created.order.customerEmail,
        customerName: created.order.customerName,
        merchantId: config.payment.merchantId || undefined,
        callbackUrl: redirectUrl,
        orderId: created.order.id,
        orderNumber: created.order.number,
        storeId: created.order.storeId,
        storefrontId: created.order.storefrontId,
        idempotencyKey: `charge:${created.order.id}`,
        providerPreference: config.payment.providerPreference,
      });
      storefrontRepo.setPaymentIntent(created.order.id, charge);
      return {
        orderNumber: created.order.number,
        redirectUrl,
        paymentUrl: charge.url,
      };
    } catch (error) {
      // Do not leave an unpaid order behind when the charge cannot be started.
      try {
        storefrontRepo.markPaymentFailed(created.order.id, 'Payment could not be started.');
      } catch {
        /* the provider error is the useful one to surface */
      }
      return { error: (error as Error).message };
    }
  }

  return { orderNumber: created.order.number, redirectUrl };
}
