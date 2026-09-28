import type { MetadataRoute } from 'next';

export const dynamic = 'force-static';

/** PWA manifest — the site is installable and ready for a future offline/app shell. */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'ROOTSLOCKER',
    short_name: 'ROOTSLOCKER',
    description: 'Your personal shopping and shipping partner in India.',
    start_url: '/account/',
    display: 'standalone',
    background_color: '#FFFDF8',
    theme_color: '#1A1916',
    icons: [
      { src: '/logo-mark.svg', sizes: 'any', type: 'image/svg+xml' },
      { src: '/icon-192.png', sizes: '192x192', type: 'image/png' },
      { src: '/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
    ],
  };
}
