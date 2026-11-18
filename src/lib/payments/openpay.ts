// OpenPay (`@fiatden/openpay`) adapter for storefront checkout.
//
// The SDK key is server-only and lives in env. Per-storefront settings hold
// only the merchant id, publishable key, currency, and provider preference.
// Every money flow follows the SDK's guidance: start via API, confirm via a
// signed webhook, and pass an idempotency key so a retry cannot charge twice.

import {
  OpenPayApi,
  OpenPayError,
  constructWebhookEvent,
  type WebhookEnvelope,
} from '@fiatden/openpay';
import { env } from '@/env';

export function isOpenPayConfigured(): boolean {
  return Boolean(env().OPENPAY_SECRET_KEY);
}

function getClient(): OpenPayApi | null {
  const key = env().OPENPAY_SECRET_KEY;
  if (!key) return null;
  const baseUrl = env().OPENPAY_BASE_URL.trim();
  return new OpenPayApi(key, baseUrl ? { baseUrl, platformName: 'Store Point' } : undefined);
}

export interface CreateChargeInput {
  amountCents: number;
  currency: string;
  email: string;
  customerName: string;
  merchantId?: string;
  callbackUrl: string;
  orderId: string;
  orderNumber: string;
  storeId: string;
  storefrontId: string;
  idempotencyKey: string;
  providerPreference?: '' | 'paystack' | 'flutterwave' | 'korapay' | 'hyperswitch';
}

export interface CreateChargeResult {
  reference: string;
  url: string;
  provider: string;
}

/** Start an OpenPay hosted charge and return where to send the customer. */
export async function createOpenPayCharge(input: CreateChargeInput): Promise<CreateChargeResult> {
  const openpay = getClient();
  if (!openpay) {
    throw new Error('Online payments are not configured. Add OPENPAY_SECRET_KEY on the server.');
  }

  try {
    const charge = await openpay.charges.create({
      amount: input.amountCents,
      email: input.email,
      currency: input.currency,
      customer_name: input.customerName,
      ...(input.merchantId ? { merchant_id: input.merchantId } : {}),
      callback_url: input.callbackUrl,
      metadata: {
        storefrontOrderId: input.orderId,
        storefrontOrderNumber: input.orderNumber,
        storeId: input.storeId,
        storefrontId: input.storefrontId,
      },
      ...(input.providerPreference ? { provider_preference: input.providerPreference } : {}),
      idempotency_key: input.idempotencyKey,
    });

    const url = charge.authorization_url ?? charge.checkout_url;
    if (!url) {
      throw new Error('OpenPay did not return a payment URL for this charge.');
    }
    return { reference: charge.reference, url, provider: charge.provider };
  } catch (error) {
    if (error instanceof OpenPayError) {
      const code = error.code ? ` (${error.code})` : '';
      throw new Error(`OpenPay rejected the payment${code}: ${error.message}`);
    }
    throw error;
  }
}

/**
 * Verify and parse a webhook delivery. Returns null when no webhook secret is
 * configured or the signature is missing/invalid/expired — callers must treat
 * that as an unauthenticated request and reject it.
 */
export function verifyOpenPayWebhook(
  rawBody: string,
  signature: string | null,
  timestamp: string | null,
): WebhookEnvelope<Record<string, unknown>> | null {
  const secret = env().OPENPAY_WEBHOOK_SECRET || env().OPENPAY_SECRET_KEY;
  if (!secret) return null;
  try {
    return constructWebhookEvent<Record<string, unknown>>(rawBody, signature, secret, {
      ...(timestamp ? { timestamp } : {}),
      toleranceSeconds: 300,
    });
  } catch {
    return null;
  }
}

/** Best-effort order lookup from a webhook payload / charge object. */
export function webhookOrderHints(data: Record<string, unknown>): {
  reference: string;
  orderId: string;
  status: string;
} {
  const charge =
    data && typeof data.charge === 'object' && data.charge !== null
      ? (data.charge as Record<string, unknown>)
      : data;
  const metadata =
    charge && typeof charge.metadata === 'object' && charge.metadata !== null
      ? (charge.metadata as Record<string, unknown>)
      : (data.metadata as Record<string, unknown> | undefined) ?? {};
  const reference =
    (typeof charge?.reference === 'string' && charge.reference) ||
    (typeof data.reference === 'string' && data.reference) ||
    (typeof data.payment_reference === 'string' && data.payment_reference) ||
    '';
  const orderId =
    (typeof metadata.storefrontOrderId === 'string' && metadata.storefrontOrderId) ||
    (typeof metadata.order_id === 'string' && metadata.order_id) ||
    '';
  const status =
    (typeof charge?.status === 'string' && charge.status) ||
    (typeof data.status === 'string' && data.status) ||
    '';
  return { reference, orderId, status };
}
