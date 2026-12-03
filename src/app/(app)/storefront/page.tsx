import { redirect } from 'next/navigation';
import Link from 'next/link';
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
import { DomainVerificationPanel } from './domain-verification-panel';
import { StorefrontAdminTabs, type StorefrontAdminTab } from './storefront-admin-tabs';
import { PromotionsPanel } from './promotions-panel';
import { OrdersPanel } from './orders-panel';
import { CopyLinkButton } from './copy-link-button';
import { InquiriesPanel } from './inquiries-panel';

export const dynamic = 'force-dynamic';

export default async function StorefrontAdminPage() {
  const { storeId, roles, session } = await requireActiveStore();
  const canReadConfig = can(roles, Permission.StorefrontRead);
  const canManageConfig = can(roles, Permission.StorefrontManage);
  const canManageProducts = can(roles, Permission.StorefrontProductsManage);
  const canManageOrders = can(roles, Permission.StorefrontOrdersManage);
  const canManagePromotions = can(roles, Permission.StorefrontPromotionsManage);
  const canReadInquiries = can(roles, Permission.StorefrontInquiriesRead);
  const canManageInquiries = can(roles, Permission.StorefrontInquiriesManage);
  const canDeleteInquiries = can(roles, Permission.StorefrontInquiriesDelete);
  const canShareToChat = can(roles, Permission.MessagingWrite);

  if (!canReadConfig && !canManageProducts && !canManageOrders && !canReadInquiries) {
    redirect('/dashboard');
  }

  const storefront = storefrontRepo.ensureForStore(storeId, session.userId!);
  const store = storesRepo.byId(storeId)!;
  const config = storefrontConfig(storefront, store.name);
  const products = canReadConfig || canManageProducts ? productsRepo.list(storeId) : [];
  const orders = canReadConfig || canManageOrders ? storefrontRepo.listOrders(storeId, 100) : [];
  const counts = storefrontRepo.counts(storeId);
  const analytics = storefrontRepo.analytics(storeId);
  const coupons = canReadConfig || canManagePromotions ? storefrontRepo.listCoupons(storeId) : [];
  const activeCouponCount = coupons.filter((c) => c.active === 1).length;
  const contacts = canReadInquiries || canManageInquiries ? storefrontRepo.listContacts(storeId) : [];
  const unreadContactCount = contacts.filter((c) => c.status === 'unread').length;
  const appUrl = env().APP_URL.replace(/\/$/, '');
  const publicUrl = `${appUrl}/s/${storefront.slug}`;
  const publishedCount = products.filter((product) => product.onlinePublished === 1 && product.active === 1).length;
  const featuredCount = products.filter((product) => product.onlineFeatured === 1 && product.active === 1).length;
  const canSeeRevenue = canReadConfig || can(roles, Permission.ReportsProfit);
  const paymentReady = config.payment.mode === 'manual' || isOpenPayConfigured();

  const checklist = [
    ...(canReadConfig || canManageProducts
      ? [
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
        ]
      : []),
    ...(canReadConfig || canManageConfig
      ? [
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
        ]
      : []),
  ];

  const tabs: StorefrontAdminTab[] = [];

  if (canReadConfig) {
    tabs.push({
      id: 'overview',
      label: 'Overview',
      description: 'How the shop is set up and what to do next.',
      content: (
        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            {canSeeRevenue && (
              <Card>
                <CardHeader className="pb-2">
                  <CardDescription>Online revenue</CardDescription>
                  <CardTitle className="text-2xl tabular-nums">
                    {formatMoney(analytics.totalRevenueCents, store.currency)}
                  </CardTitle>
                </CardHeader>
                <CardContent className="text-xs text-muted-foreground tabular-nums">
                  {analytics.paid} paid · avg {formatMoney(analytics.averageOrderCents, store.currency)}
                </CardContent>
              </Card>
            )}
            <Card>
              <CardHeader className="pb-2">
                <CardDescription>Orders to process</CardDescription>
                <CardTitle className="text-2xl tabular-nums">
                  {analytics.pending + (analytics.paid - analytics.fulfilled)}
                </CardTitle>
              </CardHeader>
              <CardContent className="text-xs text-muted-foreground tabular-nums">
                {counts.pending} awaiting payment · {analytics.paid - analytics.fulfilled} to fulfill
              </CardContent>
            </Card>
            <Card>
              <CardHeader className="pb-2">
                <CardDescription>Products online</CardDescription>
                <CardTitle className="text-2xl tabular-nums">{publishedCount}</CardTitle>
              </CardHeader>
              <CardContent className="text-xs text-muted-foreground tabular-nums">
                {featuredCount} featured · {analytics.activeHoldCount} unit{analytics.activeHoldCount === 1 ? '' : 's'} held
              </CardContent>
            </Card>
            <Card>
              <CardHeader className="pb-2">
                <CardDescription>Active promos</CardDescription>
                <CardTitle className="text-2xl tabular-nums">{activeCouponCount}</CardTitle>
              </CardHeader>
              <CardContent className="text-xs text-muted-foreground tabular-nums">
                {analytics.fulfilled} order{analytics.fulfilled === 1 ? '' : 's'} fulfilled
              </CardContent>
            </Card>
          </div>

          {checklist.length > 0 && (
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
          )}
        </div>
      ),
    });
  }

  if (canReadConfig || canManageConfig) {
    tabs.push({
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
                canManage={canManageConfig}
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
                storefrontId={storefront.id}
                onlinePaymentsConfigured={isOpenPayConfigured()}
                canManage={canManageConfig}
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
    });
  }

  if (canReadConfig || canManageProducts) {
    tabs.push({
      id: 'products',
      label: 'Products',
      badge: String(publishedCount),
      description: 'Choose what is listed, set online & compare-at prices, add up to 6 photos, and feature products.',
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
              canManage={canManageProducts}
              products={products.map((product) => ({
                id: product.id,
                sku: product.sku,
                name: product.name,
                cataloguePriceCents: product.sellCents,
                onlinePriceCents: product.onlinePriceCents,
                onlineCompareAtCents: product.onlineCompareAtCents ?? null,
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
    });
  }

  if (canReadConfig || canManagePromotions) {
    tabs.push({
      id: 'promotions',
      label: 'Promotions',
      badge: activeCouponCount > 0 ? String(activeCouponCount) : undefined,
      description: 'Create and manage discount promo codes for your online shoppers.',
      content: (
        <PromotionsPanel
          storeId={storeId}
          currency={store.currency}
          coupons={coupons}
          canManage={canManagePromotions}
        />
      ),
    });
  }

  if (canReadConfig || canManageOrders) {
    tabs.push({
      id: 'orders',
      label: 'Orders',
      badge: String(counts.pending),
      description: 'Confirm payments, cancel unpaid orders, filter statuses, and add tracking.',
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
            <OrdersPanel
              storeId={storeId}
              canManage={canManageOrders}
              rows={orders.map((order) => ({
                order,
                items: storefrontRepo.orderItems(order.id),
              }))}
            />
          </CardContent>
        </Card>
      ),
    });
  }

  if (canReadInquiries || canManageInquiries) {
    tabs.push({
      id: 'inquiries',
      label: 'Inquiries',
      badge: unreadContactCount > 0 ? String(unreadContactCount) : undefined,
      description: 'Customer contact messages and inquiries sent from your online storefront.',
      content: (
        <InquiriesPanel
          storeId={storeId}
          contacts={contacts}
          canManage={canManageInquiries}
          canDelete={canDeleteInquiries}
          canShareToChat={canShareToChat}
        />
      ),
    });
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Online storefront"
        description="Your store's public shop — domain, theme, white-label branding, checkout, and online orders."
        actions={
          <div className="flex flex-wrap gap-2">
            <CopyLinkButton url={publicUrl} />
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
        <Link href={publicUrl} target="_blank" className="break-all text-primary underline-offset-4 hover:underline">
          {publicUrl}
        </Link>
        {(canReadConfig || canManageProducts) && (
          <span className="text-muted-foreground">
            · {publishedCount} product{publishedCount === 1 ? '' : 's'} listed ·{' '}
            {config.payment.mode === 'online' ? 'OpenPay online checkout' : 'Pay on delivery / in store'}
          </span>
        )}
      </div>

      <StorefrontAdminTabs tabs={tabs} />
    </div>
  );
}
