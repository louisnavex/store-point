import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { notFound } from 'next/navigation';
import { storefrontRepo, storefrontConfig } from '@/lib/db/repositories/storefront.repo';
import { storesRepo } from '@/lib/db/repositories/stores.repo';
import { StorefrontView } from '@/components/storefront/storefront-view';

export const dynamic = 'force-dynamic';

async function resolveStorefront() {
  const host = (await headers()).get('host')?.split(':')[0] ?? '';
  return host ? storefrontRepo.publicByDomain(host) : undefined;
}

export async function generateMetadata(): Promise<Metadata> {
  const storefront = await resolveStorefront();
  if (!storefront) return { title: 'Store not found' };
  const store = storesRepo.byId(storefront.storeId);
  const config = storefrontConfig(storefront, store?.name ?? 'Store');
  const url = storefront.domain ? `https://${storefront.domain}` : undefined;
  const title = config.seo.title || config.branding.displayName;
  const heroImage = config.theme.heroImageUrl
    ? config.theme.heroImageUrl.startsWith('/') && url
      ? `${url}${config.theme.heroImageUrl}`
      : config.theme.heroImageUrl
    : undefined;
  return {
    title,
    description: config.seo.description,
    ...(url ? { alternates: { canonical: url } } : {}),
    openGraph: {
      title,
      description: config.seo.description,
      ...(url ? { url } : {}),
      siteName: config.branding.displayName,
      type: 'website',
      ...(heroImage ? { images: [{ url: heroImage }] } : {}),
    },
    twitter: { card: heroImage ? 'summary_large_image' : 'summary', title, description: config.seo.description },
  };
}

/**
 * Custom-domain entry point. The proxy rewrites requests on a configured host
 * here; the storefront is resolved from the Host header only when its domain is
 * verified and live.
 */
export default async function DomainStorefrontPage() {
  const storefront = await resolveStorefront();
  if (!storefront) notFound();
  return <StorefrontView storefront={storefront} />;
}
