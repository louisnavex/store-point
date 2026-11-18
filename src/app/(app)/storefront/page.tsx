import { redirect } from 'next/navigation';
import Link from 'next/link';
import { format } from 'date-fns';
import { requireActiveStore, can } from '@/lib/auth/guards';
import { Permission } from '@/lib/rbac';
import { env } from '@/env';
import { storefrontRepo, storefrontConfig } from '@/lib/db/repositories/storefront.repo';
import { productsRepo } from '@/lib/db/repositories/products.repo';
import { storesRepo } from '@/lib/db/repositories/stores.repo';
import { isOpenPayConfigured } from '@/lib/payments/openpay';
import { formatMoney } from '@/lib/utils';
import { PageHeader } from '@/components/ui/page-header';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { StorefrontSettingsForm } from './storefront-settings-form';
import { ProductPublishList } from './product-publish-list';
import { OrderActions } from './order-actions';
import { DomainVerificationPanel } from './domain-verification-panel';
import { FulfillmentForm } from './fulfillment-form';

export const dynamic = 'force-dynamic';

export default async function StorefrontAdminPage() {
  const { storeId, roles, session } = await requireActiveStore();
  if (!can(roles, Permission.StorefrontRead)) redirect('/dashboard');

  const storefront = storefrontRepo.ensureForStore(storeId, session.userId!);
  const store = storesRepo.byId(storeId)!;
  const config = storefrontConfig(storefront, store.name);
  const products = productsRepo.list(storeId);
  const orders = storefrontRepo.listOrders(storeId, 30);
  const counts = storefrontRepo.counts(storeId);
  const appUrl = env().APP_URL.replace(/\/$/, '');
  const publicUrl = `${appUrl}/s/${storefront.slug}`;
  const publishedCount = products.filter((product) => product.onlinePublished === 1 && product.active === 1).length;
  const canManage = can(roles, Permission.StorefrontManage);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Online storefront"
        description="Your store's public shop — domain, theme, white-label branding, checkout, and online orders."
        actions={
          <div className="flex gap-2">
            <Button asChild variant="outline">
              <a href={publicUrl} target="_blank" rel="noreferrer">
                Open storefront
              </a>
            </Button>
          </div>
        }
      />

      <div className="flex flex-wrap items-center gap-2 text-sm">
        <Badge variant={storefront.status === 'live' ? 'success' : storefront.status === 'paused' ? 'warning' : 'muted'}>
          {storefront.status === 'live' ? 'Live' : storefront.status === 'paused' ? 'Paused' : 'Draft'}
        </Badge>
        <Link href={publicUrl} target="_blank" className="text-primary underline-offset-4 hover:underline">
          {publicUrl}
        </Link>
        <span className="text-muted-foreground">
          · {publishedCount} product{publishedCount === 1 ? '' : 's'} listed ·{' '}
          {config.payment.mode === 'online' ? 'OpenPay online checkout' : 'Pay on delivery / in store'}
        </span>
      </div>

      <div className="grid gap-3 sm:grid-cols-3">
        <Card>
          <CardHeader className="pb-2">
            <CardDescription>Pending orders</CardDescription>
            <CardTitle className="text-2xl">{counts.pending}</CardTitle>
          </CardHeader>
          <CardContent className="text-xs text-muted-foreground">Awaiting payment or confirmation</CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardDescription>Paid orders</CardDescription>
            <CardTitle className="text-2xl">{counts.paid}</CardTitle>
          </CardHeader>
          <CardContent className="text-xs text-muted-foreground">Posted to sales &amp; the ledger</CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardDescription>Payment provider</CardDescription>
            <CardTitle className="text-2xl">{config.payment.mode === 'online' ? 'OpenPay' : 'Manual'}</CardTitle>
          </CardHeader>
          <CardContent className="text-xs text-muted-foreground">
            {config.payment.mode === 'online'
              ? isOpenPayConfigured()
                ? 'Server key configured'
                : 'OPENPAY_SECRET_KEY missing'
              : 'Staff collect payment and mark paid'}
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Storefront settings</CardTitle>
          <CardDescription>
            Domain, theme, white-label branding, tax-free pricing, shipping, and checkout.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <StorefrontSettingsForm
            storeId={storeId}
            onlinePaymentsConfigured={isOpenPayConfigured()}
            initial={{
              slug: storefront.slug,
              status: storefront.status,
              domain: storefront.domain ?? '',
              domainStatus: storefront.domainStatus,
              theme: config.theme,
              branding: config.branding,
              payment: config.payment,
              shipping: config.shipping,
              seo: config.seo,
            }}
          />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Domain verification</CardTitle>
          <CardDescription>
            Prove you control the hostname with a DNS TXT record. Only verified, live domains serve
            traffic.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <DomainVerificationPanel
            storeId={storeId}
            domain={storefront.domain}
            domainStatus={storefront.domainStatus}
            token={storefront.domainVerificationToken}
            verifiedAt={storefront.domainVerifiedAt}
            lastCheckedAt={storefront.domainLastCheckedAt}
          />
          <p className="border-t pt-3 text-xs text-muted-foreground">
            The reverse proxy must serve this app for the hostname and preserve the original{' '}
            <code>Host</code> header. Until verification the storefront stays available at{' '}
            <Link href={publicUrl} target="_blank" className="underline">
              {publicUrl}
            </Link>
            .
          </p>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Products online</CardTitle>
          <CardDescription>
            Only listed products appear on the storefront. Prices and stock always come from the
            catalogue.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <ProductPublishList
            storeId={storeId}
            products={products.map((product) => ({
              id: product.id,
              sku: product.sku,
              name: product.name,
              cataloguePriceCents: product.sellCents,
              onlinePriceCents: product.onlinePriceCents,
              onlineImagesJson: product.onlineImagesJson,
              stockQty: product.stockQty,
              active: product.active,
              onlinePublished: product.onlinePublished,
            }))}
          />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Online orders</CardTitle>
          <CardDescription>
            Paying an order creates a normal sale: stock is decremented and the finance ledger is
            credited automatically.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {orders.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted-foreground">No online orders yet.</p>
          ) : (
            <ul className="divide-y">
              {orders.map((order) => {
                const items = storefrontRepo.orderItems(order.id);
                return (
                  <li key={order.id} className="space-y-2 py-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-medium">{order.number}</span>
                        <Badge
                          variant={
                            order.status === 'paid'
                              ? 'success'
                              : order.status === 'cancelled'
                                ? 'destructive'
                                : 'warning'
                          }
                        >
                          {order.status === 'pending' ? 'Awaiting payment' : order.status}
                        </Badge>
                        {order.fulfilledAt ? <Badge variant="secondary">Fulfilled</Badge> : null}
                        <span className="text-xs text-muted-foreground">
                          {format(new Date(order.createdAt), 'PPp')} · {order.fulfillment}
                        </span>
                      </div>
                      <span className="font-semibold">{formatMoney(order.totalCents, order.currency)}</span>
                    </div>
                    <div className="text-sm text-muted-foreground">
                      {order.customerName} · {order.customerEmail}
                      {order.customerPhone ? ` · ${order.customerPhone}` : ''}
                    </div>
                    <div className="text-xs text-muted-foreground">
                      {items.map((item) => `${item.productName} × ${item.qty}`).join(' · ')}
                    </div>
                    {order.shippingAddress ? (
                      <div className="text-xs text-muted-foreground">Deliver to: {order.shippingAddress}</div>
                    ) : null}
                    {order.status === 'pending' && canManage ? (
                      <OrderActions storeId={storeId} orderId={order.id} />
                    ) : null}
                    {order.status === 'paid' && canManage ? (
                      <FulfillmentForm
                        storeId={storeId}
                        orderId={order.id}
                        trackingNumber={order.trackingNumber}
                        trackingUrl={order.trackingUrl}
                        fulfilledAt={order.fulfilledAt}
                      />
                    ) : null}
                    {order.trackingNumber || order.trackingUrl ? (
                      <div className="text-xs text-muted-foreground">
                        Tracking: {order.trackingNumber}
                        {order.trackingUrl ? (
                          <>
                            {' '}
                            <a className="text-primary underline" href={order.trackingUrl} target="_blank" rel="noreferrer">
                              open tracking
                            </a>
                          </>
                        ) : null}
                      </div>
                    ) : null}
                    {order.status === 'paid' && order.saleId ? (
                      <Link href={`/sales/${order.saleId}`} className="text-xs text-primary underline">
                        View recorded sale
                      </Link>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
