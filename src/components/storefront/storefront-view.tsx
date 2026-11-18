import { headers } from 'next/headers';
import { notFound } from 'next/navigation';
import { storefrontRepo, storefrontConfig } from '@/lib/db/repositories/storefront.repo';
import { storesRepo } from '@/lib/db/repositories/stores.repo';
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

  return (
    <StorefrontShop
      storefrontSlug={storefront.slug}
      isCustomDomain={isCustomDomain}
      storeName={store.name}
      currency={store.currency}
      products={products}
      theme={config.theme}
      branding={config.branding}
      shipping={config.shipping}
      accentHsl={accentHsl}
      accentFg={accentFg}
      onlinePaymentsConfigured={config.payment.mode === 'online' && isOpenPayConfigured()}
      paymentMode={config.payment.mode}
    />
  );
}
