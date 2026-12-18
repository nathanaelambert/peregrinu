/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  outputFileTracingIncludes: {
    "/api/rooms/**": ["./public/data/world-*.json"],
  },
  outputFileTracingExcludes: {
    "/**": ["./data/**", "./scripts/**"],
  },
  ...(process.env.NEXT_DIST_DIR ? { distDir: process.env.NEXT_DIST_DIR } : {}),
};

export default nextConfig;
