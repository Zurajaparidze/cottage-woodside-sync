/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  // These are server-only and must not be bundled by Next's compiler.
  serverExternalPackages: ["node-ical", "ical-generator", "@node-rs/argon2"],
};

export default nextConfig;
