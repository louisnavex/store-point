import type { MetadataRoute } from 'next';
import { env } from '@/env';
import { storefrontRepo } from '@/lib/db/repositories/storefront.repo';

export const dynamic = 'force-dynamic';

/** Only live storefronts are indexable; the staff app is excluded in robots. */
export default function sitemap(): MetadataRoute.Sitemap {
  const base = env().APP_URL.replace(/\/$/, '');
  return storefrontRepo.listLive().map((storefront) => ({
    url: `${base}/s/${storefront.slug}`,
    lastModified: new Date(storefront.updatedAt),
    changeFrequency: 'weekly',
    priority: 0.8,
  }));
}
