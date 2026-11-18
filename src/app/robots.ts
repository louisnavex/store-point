import type { MetadataRoute } from 'next';
import { env } from '@/env';

export default function robots(): MetadataRoute.Robots {
  const base = env().APP_URL.replace(/\/$/, '');
  return {
    rules: [
      {
        userAgent: '*',
        allow: ['/s/'],
        // Keep internal operations, POS, and admin screens out of search.
        disallow: ['/'],
      },
    ],
    sitemap: `${base}/sitemap.xml`,
  };
}
