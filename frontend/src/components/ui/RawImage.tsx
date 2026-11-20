import type { ImgHTMLAttributes } from 'react';

/**
 * A plain <img> for images that next/image cannot optimise: the site is a static export (no image server), and these are
 * pre-signed upload URLs, product images from the API or inline data: URLs. Using this one component keeps the single lint
 * exception here instead of repeating it at every call site. `alt` is required; pass "" for purely decorative images.
 */
export function RawImage({ alt, ...rest }: ImgHTMLAttributes<HTMLImageElement> & { alt: string }) {
  // eslint-disable-next-line @next/next/no-img-element -- see the note above
  return <img alt={alt} {...rest} />;
}
