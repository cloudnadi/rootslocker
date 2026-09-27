/**
 * Static export → S3 + CloudFront (+ WAF). All authenticated pages are client-rendered and
 * talk to API Gateway; there is no Node server to patch or scale.
 * @type {import('next').NextConfig}
 */
const nextConfig = {
  output: 'export',
  trailingSlash: true,
  reactStrictMode: true,
  poweredByHeader: false,
  images: { unoptimized: true },
  transpilePackages: ['@rootslocker/shared'],
  eslint: { dirs: ['src'] },
};

export default nextConfig;
