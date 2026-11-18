import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { storefrontRepo, storefrontConfig } from '@/lib/db/repositories/storefront.repo';
import { storesRepo } from '@/lib/db/repositories/stores.repo';
import { StorefrontView } from '@/components/storefront/storefront-view';

export const dynamic = 'force-dynamic';

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { slug } = await params;
  const storefront = storefrontRepo.publicBySlug(slug);
  if (!storefront) return { title: 'Store not found' };
  const store = storesRepo.byId(storefront.storeId);
  const config = storefrontConfig(storefront, store?.name ?? 'Store');
  return {
    title: config.seo.title || config.branding.displayName,
    description: config.seo.description,
  };
}

export default async function StorefrontPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const storefront = storefrontRepo.publicBySlug(slug);
  if (!storefront) notFound();
  return <StorefrontView storefront={storefront} />;
}
