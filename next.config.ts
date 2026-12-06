import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // The commit this build came from; compared with /api/version to spot a newer release.
  env: { NEXT_PUBLIC_APP_VERSION: process.env.VERCEL_GIT_COMMIT_SHA || "" },
  // Backend packages run as plain Node modules inside the API function.
  serverExternalPackages: ["pg", "mongoose", "web-push", "multer", "express", "bcryptjs", "jsonwebtoken"],
  // Photos from Vercel Blob can be served as small, cached previews
  // (/_next/image), so the chat loads thumbnails instead of full photos.
  images: {
    remotePatterns: [{ protocol: "https", hostname: "*.public.blob.vercel-storage.com" }],
    formats: ["image/webp"],
    minimumCacheTTL: 60 * 60 * 24 * 365,
  },
  // Security headers on every page and API response.
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          // Other sites can't embed the app in a frame (clickjacking).
          { key: "X-Frame-Options", value: "DENY" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          // Don't leak chat URLs to other sites.
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          // Camera / mic / location only for this app itself.
          { key: "Permissions-Policy", value: "camera=(self), microphone=(self), geolocation=(self)" },
          // Always use HTTPS.
          { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" },
        ],
      },
    ];
  },
  async rewrites() {
    return [
      // Photos uploaded before the move to Vercel Blob are served by the API.
      { source: "/uploads/:path*", destination: "/api/legacy-uploads/:path*" },
    ];
  },
};

export default nextConfig;
