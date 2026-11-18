import { redirect } from 'next/navigation';
import Link from 'next/link';
import { format } from 'date-fns';
import { Check, ChevronRight, Circle } from 'lucide-react';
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
import { StorefrontAdminTabs } from './storefront-admin-tabs';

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
  const featuredCount = products.filter((product) => product.onlineFeatured === 1 && product.active === 1).length;
  const canManage = can(roles, Permission.StorefrontManage);
  const paymentReady = config.payment.mode === 'manual' || isOpenPayConfigured();

  const checklist = [
    {
      label: 'List products online',
      hint:
        products.length === 0
          ? 'Add products to your catalogue first'
          : `${publishedCount} of ${products.length} product${products.length === 1 ? '' : 's'} listed`,
      done: publishedCount > 0,
      href: '#products',
    },
    {
      label: 'Feature a few products',
      hint: featuredCount > 0 ? `${featuredCount} in the featured collection` : 'Highlight best sellers on the homepage',
      done: featuredCount > 0,
      href: '#products',
    },
    {
      label: 'Set up payments',
      hint: config.payment.mode === 'online' ? (paymentReady ? 'OpenPay is configured' : 'OPENPAY_SECRET_KEY is missing') : 'Pay on delivery / in store',
      done: paymentReady,
      href: '#settings',
    },
    {
      label: 'Verify a custom domain',
      hint: storefront.domain ? (storefront.domainStatus === 'verified' ? storefront.domain : `${storefront.domain} · not verified yet`) : 'Optional — the /s/ address always works',
      done: !!storefront.domain && storefront.domainStatus === 'verified',
      href: '#settings',
    },
    {
      label: 'Open the storefront',
      hint:
        storefront.status === 'live'
          ? 'Live and accepting orders'
          : storefront.status === 'paused'
            ? 'Paused — customers cannot order'
            : 'Draft — not public yet',
      done: storefront.status === 'live',
      href: '#settings',
    },
  ];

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

      <StorefrontAdminTabs
        tabs={[
          {
            id: 'overview',
            label: 'Overview',
            description: 'How the shop is set up and what to do next.',
            content: (
              <div className="space-y-4">
                <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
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
                      <CardDescription>Products online</CardDescription>
                      <CardTitle className="text-2xl">{publishedCount}</CardTitle>
                    </CardHeader>
                    <CardContent className="text-xs text-muted-foreground">Visible to customers</CardContent>
                  </Card>
                  <Card>
                    <CardHeader className="pb-2">
                      <CardDescription>Featured</CardDescription>
                      <CardTitle className="text-2xl">{featuredCount}</CardTitle>
                    </CardHeader>
                    <CardContent className="text-xs text-muted-foreground">Highlighted on the homepage</CardContent>
                  </Card>
                </div>

                <Card>
                  <CardHeader>
                    <CardTitle className="text-base">Launch checklist</CardTitle>
                    <CardDescription>Jump straight to the section that needs attention.</CardDescription>
                  </CardHeader>
                  <CardContent>
                    <ul className="divide-y">
                      {checklist.map((item) => (
                        <li key={item.label}>
                          <a
                            href={item.href}
                            className="group flex items-center gap-3 rounded-lg py-3 pr-1 transition hover:bg-muted/40"
                          >
                            <span
                              className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full ${
                                item.done ? 'bg-success/15 text-success' : 'bg-muted text-muted-foreground'
                              }`}
                            >
                              {item.done ? <Check className="h-3.5 w-3.5" /> : <Circle className="h-3 w-3" />}
                            </span>
                            <span className="min-w-0 flex-1">
                              <span className="block text-sm font-medium">{item.label}</span>
                              <span className="block truncate text-xs text-muted-foreground">{item.hint}</span>
                            </span>
                            <ChevronRight className="h-4 w-4 text-muted-foreground transition group-hover:translate-x-0.5" />
                          </a>
                        </li>
                      ))}
                    </ul>
                  </CardContent>
                </Card>
              </div>
            ),
          },
          {
            id: 'settings',
            label: 'Shop settings',
            description: 'Domain, branding, theme, payments, shipping, and SEO.',
            content: (
              <div className="space-y-4">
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
                    <details className="group rounded-lg border bg-muted/20 p-3">
                      <summary className="flex cursor-pointer list-none items-center justify-between gap-2 text-sm font-medium [&::-webkit-details-marker]:hidden">
                        How domain verification works
                        <ChevronRight className="h-4 w-4 transition group-open:rotate-90" />
                      </summary>
                      <ol className="mt-2 list-decimal space-y-1 pl-5 text-xs text-muted-foreground">
                        <li>Save the custom domain in Shop settings below.</li>
                        <li>Add the TXT record shown above at your DNS provider.</li>
                        <li>Run Check DNS now. Once the token matches, the domain is verified.</li>
                      </ol>
                      <p className="mt-2 border-t pt-2 text-xs text-muted-foreground">
                        The reverse proxy must serve this app for the hostname and preserve the original{' '}
                        <code>Host</code> header. Until verification the storefront stays available at{' '}
                        <Link href={publicUrl} target="_blank" className="underline">
                          {publicUrl}
                        </Link>
                        .
                      </p>
                    </details>
                  </CardContent>
                </Card>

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
              </div>
            ),
          },
          {
            id: 'products',
            label: 'Products',
            badge: String(publishedCount),
            description: 'Choose what is listed, set online prices, add photos, and feature products.',
            content: (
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
                      onlineFeatured: product.onlineFeatured,
                    }))}
                  />
                </CardContent>
              </Card>
            ),
          },
          {
            id: 'orders',
            label: 'Orders',
            badge: String(counts.pending),
            description: 'Confirm payments, cancel unpaid orders, and add tracking.',
            content: (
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
                          <li key={order.id}>
                            <details className="group rounded-lg border border-transparent px-2 py-3 open:border-border open:bg-muted/20">
                              <summary className="flex cursor-pointer list-none flex-wrap items-center justify-between gap-2 [&::-webkit-details-marker]:hidden">
                                <span className="flex min-w-0 flex-wrap items-center gap-2">
                                  <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground transition group-open:rotate-90" />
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
                                </span>
                                <span className="ml-6 font-semibold">{formatMoney(order.totalCents, order.currency)}</span>
                              </summary>

                              <div className="mt-3 space-y-2 pl-6 text-sm">
                                <div className="text-muted-foreground">
                                  {order.customerName} · {order.customerEmail}
                                  {order.customerPhone ? ` · ${order.customerPhone}` : ''}
                                </div>
                                <div className="text-xs text-muted-foreground">
                                  {items.map((item) => `${item.productName} × ${item.qty}`).join(' · ')}
                                </div>
                                {order.shippingAddress ? (
                                  <div className="text-xs text-muted-foreground">Deliver to: {order.shippingAddress}</div>
                                ) : null}
                                {order.note ? (
                                  <div className="text-xs text-muted-foreground">Note: {order.note}</div>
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
                                  <Link href={`/sales/${order.saleId}`} className="inline-block text-xs text-primary underline">
                                    View recorded sale
                                  </Link>
                                ) : null}
                              </div>
                            </details>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </CardContent>
              </Card>
            ),
          },
        ]}
      />
    </div>
  );
}
