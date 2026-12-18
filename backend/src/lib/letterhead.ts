import { LOGO_DOT_PATH, LOGO_KEY_PATH, LOGO_TAGLINE_PATH, LOGO_WORDMARK_PATH } from '../data/logo-paths';
import type { PdfDocument } from './pdf';

export const NAVY: [number, number, number] = [26 / 255, 36 / 255, 90 / 255];
export const ORANGE: [number, number, number] = [238 / 255, 115 / 255, 0];

/** Grey of the tagline in the master artwork (#9C9C9C). */
export const TAGLINE_GREY: [number, number, number] = [156 / 255, 156 / 255, 156 / 255];

/**
 * The full RootsLocker logo (mark, wordmark and tagline, as frontend/public/brand/rootslocker-logo.svg) at the top-left
 * of a page. `top` is the distance from the top edge and `height` the logo's height; it is 938 x 315 wide by high.
 */
export function drawLogo(doc: PdfDocument, left: number, top: number, height = 48) {
  const scale = height / 315;
  doc.svgPath(LOGO_KEY_PATH, left, top, scale, NAVY);
  doc.svgPath(LOGO_DOT_PATH, left, top, scale, ORANGE);
  doc.svgPath(LOGO_WORDMARK_PATH, left, top, scale, NAVY);
  doc.svgPath(LOGO_TAGLINE_PATH, left, top, scale, TAGLINE_GREY);
}
