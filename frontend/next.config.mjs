import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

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
  // The npm workspace root (one level up). Pinned so a stray lockfile elsewhere on the machine
  // (e.g. ~/package-lock.json) is never mistaken for the project root.
  outputFileTracingRoot: resolve(dirname(fileURLToPath(import.meta.url)), '..'),
};

export default nextConfig;
