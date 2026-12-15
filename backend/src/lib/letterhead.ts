import { LOGO_DOT_PATH, LOGO_KEY_PATH, LOGO_WORDMARK_PATH } from '../data/logo-paths';
import type { PdfDocument } from './pdf';

export const NAVY: [number, number, number] = [26 / 255, 36 / 255, 90 / 255];
export const ORANGE: [number, number, number] = [238 / 255, 115 / 255, 0];

/** The RootsLocker mark and wordmark at the top-left of a page (`top` is the distance from the top edge). */
export function drawLogo(doc: PdfDocument, left: number, top: number, height = 38) {
  const scale = height / 315;
  doc.svgPath(LOGO_KEY_PATH, left, top, scale, NAVY);
  doc.svgPath(LOGO_DOT_PATH, left, top, scale, ORANGE);
  // The wordmark (x 310-934, y 144-207 in the master artwork) sits right of the mark, vertically centred on it.
  const ws = scale * 0.85;
  doc.svgPath(LOGO_WORDMARK_PATH, left + 276 * scale + 10 - 310 * ws, top + 157.5 * scale - 175.5 * ws, ws, NAVY);
}
