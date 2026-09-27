/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  serverExternalPackages: ['better-sqlite3', 'mongoose', 'bcryptjs'],
  // Next.js 16 uses Turbopack by default. Empty config silences the warning.
  turbopack: {},
  // Allow server actions from configured origins (ALLOWED_ORIGINS env var, comma-separated)
  experimental: {
    serverActions: {
      allowedOrigins: (process.env.ALLOWED_ORIGINS || 'localhost:3000')
        .split(',')
        .map((o) => o.trim())
        .filter(Boolean),
      // Attachment uploads (images, voice notes, video, documents) flow through
      // server actions. Keep this a little above the per-message total cap so
      // multi-file posts are not rejected by the transport before validation.
      bodySizeLimit: '56mb',
    },
  },
};

export default nextConfig;
