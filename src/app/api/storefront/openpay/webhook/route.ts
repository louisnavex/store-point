import { NextResponse } from 'next/server';
import { verifyOpenPayWebhook, webhookOrderHints } from '@/lib/payments/openpay';
import { storefrontRepo } from '@/lib/db/repositories/storefront.repo';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * OpenPay webhook receiver.
 *
 * Deliveries are verified against the raw body with the SDK's signature helper
 * before any state is touched; an unsigned or stale payload is rejected. The
 * order confirmation itself is idempotent, so provider retries are safe.
 */
export async function POST(req: Request) {
  const rawBody = await req.text();
  const signature =
    req.headers.get('x-webhook-signature-v1') ?? req.headers.get('x-webhook-signature');
  const timestamp = req.headers.get('x-webhook-timestamp');

  if (!signature) {
    return NextResponse.json({ error: 'Missing signature' }, { status: 401 });
  }

  const event = verifyOpenPayWebhook(rawBody, signature, timestamp);
  if (!event) {
    return NextResponse.json({ error: 'Invalid signature' }, { status: 401 });
  }

  const data = (event.data ?? {}) as Record<string, unknown>;
  const hints = webhookOrderHints(data);
  const order =
    (hints.reference ? storefrontRepo.orderByAnyPaymentReference(hints.reference) : undefined) ??
    (hints.orderId ? storefrontRepo.orderByIdAny(hints.orderId) : undefined);

  if (!order) {
    // Acknowledge unknown events so the provider does not retry forever. This
    // can legitimately happen for charges created outside this storefront.
    return NextResponse.json({ received: true, ignored: true });
  }

  try {
    if (event.type === 'charge.success' || event.type === 'checkout.session.completed') {
      storefrontRepo.markPaid({
        orderId: order.id,
        paymentReference: hints.reference || order.paymentReference,
        paymentProvider: order.paymentProvider,
      });
    } else if (event.type === 'charge.failed' || event.type === 'checkout.session.expired') {
      storefrontRepo.markPaymentFailed(order.id, 'Payment was not completed.');
    }
  } catch (error) {
    // A paid charge that cannot become a sale (for example stock ran out) must
    // not be acknowledged: returning 5xx lets the provider retry after the
    // store fixes stock, and the confirmation stays idempotent.
    // eslint-disable-next-line no-console
    console.error('[storefront webhook] failed to process order', order.id, error);
    return NextResponse.json({ error: 'Could not process event' }, { status: 500 });
  }

  return NextResponse.json({ received: true });
}
