import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** The destination list saved by scripts/snapshot-content.mjs, or '' (then the shared default list is used). */
function snapshotDestinationCodes() {
  try {
    const { supportedCountries } = JSON.parse(readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), '.content', 'destinations.json'), 'utf8'));
    return Array.isArray(supportedCountries) ? supportedCountries.join(',') : '';
  } catch {
    return '';
  }
}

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
  env: { NEXT_PUBLIC_SUPPORTED_COUNTRIES: snapshotDestinationCodes() },
  // The npm workspace root (one level up). Pinned so a stray lockfile elsewhere on the machine
  // (e.g. ~/package-lock.json) is never mistaken for the project root.
  outputFileTracingRoot: resolve(dirname(fileURLToPath(import.meta.url)), '..'),
};

export default nextConfig;
