import { headers } from 'next/headers';
import { notFound } from 'next/navigation';
import { storefrontRepo, storefrontConfig } from '@/lib/db/repositories/storefront.repo';
import { storesRepo } from '@/lib/db/repositories/stores.repo';
import { categoriesRepo } from '@/lib/db/repositories/categories.repo';
import { StorefrontShop } from '@/components/storefront/storefront-shop';
import { hexToHSL, fgForHSL } from '@/lib/brand';
import { isOpenPayConfigured } from '@/lib/payments/openpay';
import type { Storefront } from '@/lib/types';

/**
 * Shared public storefront renderer used by both the canonical `/s/<slug>`
 * route and custom-domain requests resolved from the Host header.
 */
export async function StorefrontView({ storefront }: { storefront: Storefront }) {
  const store = storesRepo.byId(storefront.storeId);
  if (!store) notFound();

  const config = storefrontConfig(storefront, store.name);
  const products = storefrontRepo.publicProducts(storefront.storeId);
  const categories = categoriesRepo.list(storefront.storeId);
  const accentHsl = hexToHSL(config.theme.accent || '#0ea5e9');
  const accentFg = fgForHSL(accentHsl);

  const host = (await headers()).get('host')?.split(':')[0]?.toLowerCase() ?? '';
  const canonicalHost = (() => {
    try {
      return new URL(process.env.APP_URL ?? 'http://localhost:3000').hostname.toLowerCase();
    } catch {
      return '';
    }
  })();
  const isCustomDomain = !!host && !!canonicalHost && host !== canonicalHost;
  const appBase = (process.env.APP_URL ?? '').replace(/\/$/, '');
  const canonicalUrl = isCustomDomain ? `https://${host}` : `${appBase}/s/${storefront.slug}`;

  // Structured data helps search engines present the shop and its offers.
  const jsonLd = {
    '@context': 'https://schema.org',
    '@type': 'Store',
    name: config.branding.displayName || store.name,
    description: config.seo.description || config.branding.tagline,
    url: canonicalUrl,
    ...(config.branding.supportEmail ? { email: config.branding.supportEmail } : {}),
    ...(config.branding.supportPhone ? { telephone: config.branding.supportPhone } : {}),
    makesOffer: products.map((product) => ({
      '@type': 'Offer',
      itemOffered: {
        '@type': 'Product',
        name: product.name,
        sku: product.sku,
        ...(product.images[0]
          ? {
              image: product.images[0].startsWith('/')
                ? `${appBase}${product.images[0]}`
                : product.images[0],
            }
          : {}),
      },
      price: (product.priceCents / 100).toFixed(2),
      priceCurrency: store.currency,
      availability:
        product.trackStock === 1 && product.availableQty <= 0
          ? 'https://schema.org/OutOfStock'
          : 'https://schema.org/InStock',
      url: `${canonicalUrl}#${product.id}`,
    })),
  };

  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd).replace(/</g, '\\u003c') }}
      />
      <StorefrontShop
      storefrontSlug={storefront.slug}
      isCustomDomain={isCustomDomain}
      storeName={store.name}
      currency={store.currency}
      products={products}
      allCategories={categories}
      theme={config.theme}
      branding={config.branding}
      shipping={config.shipping}
      accentHsl={accentHsl}
      accentFg={accentFg}
      onlinePaymentsConfigured={config.payment.mode === 'online' && isOpenPayConfigured()}
      paymentMode={config.payment.mode}
      holdMinutes={config.payment.inventoryHoldMinutes}
    />
    </>
  );
}
