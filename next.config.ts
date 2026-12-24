import type { NextConfig } from "next";

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;

const nextConfig: NextConfig = {
  images: {
    remotePatterns: supabaseUrl
      ? [new URL("/storage/v1/object/public/products/**", supabaseUrl)]
      : [],
  },
  headers: async () => [
    {
      source: "/:path*",
      headers: [
        // Nobody may show the staff screens inside another page.
        { key: "Content-Security-Policy", value: "frame-ancestors 'none'; base-uri 'self'; object-src 'none'; form-action 'self'" },
        { key: "X-Frame-Options", value: "DENY" },
        { key: "X-Content-Type-Options", value: "nosniff" },
        { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
      ],
    },
    { source: "/video/:file", headers: [{ key: "Cache-Control", value: "public, max-age=604800" }] },
  ],
  // Product photos are shrunk in the browser first; the default limit is 1 MB.
  experimental: { serverActions: { bodySizeLimit: "4mb" } },
  // Development-only database, loaded by Node instead of the bundler.
  serverExternalPackages: ["@electric-sql/pglite"],
};

export default nextConfig;
