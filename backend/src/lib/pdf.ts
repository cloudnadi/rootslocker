/**
 * A tiny PDF writer for text documents (receipts): A4 pages, Helvetica and Helvetica-Bold, lines and
 * right-aligned text. No dependencies. Text is converted to Latin-1 (the PDF standard fonts cannot draw ₹, ¥ or
 * other symbols), so amounts are written with their currency codes.
 */

const A4 = { width: 595.28, height: 841.89 };

/** Approximate Helvetica advance widths (per 1000 units) for right alignment. */
function charWidth(ch: string, bold: boolean): number {
  if (/[0-9]/.test(ch)) return 556;
  if (' ,.:;/|!\'`'.includes(ch)) return 278;
  if ('-()[]'.includes(ch)) return 333;
  if ('ilI'.includes(ch)) return 240;
  if ('mwMW@'.includes(ch)) return 830;
  if (/[A-Z]/.test(ch)) return bold ? 740 : 690;
  return bold ? 590 : 540;
}

export function textWidth(text: string, size: number, bold = false): number {
  return ([...text].reduce((w, c) => w + charWidth(c, bold), 0) * size) / 1000;
}

/** Latin-1 safe text: known symbols are spelled out, anything else outside Latin-1 becomes "?". */
export function latin1(text: string): string {
  return text
    .replace(/₹/g, 'INR ')
    .replace(/[¥￥]/g, 'JPY ')
    .replace(/€/g, 'EUR ')
    .replace(/[–—]/g, '-')
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[…]/g, '...')
    .replace(/·/g, '-')
    .replace(/[^\x20-\x7E\xA0-\xFF]/g, '?');
}

const escapePdf = (s: string) => latin1(s).replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');

/** Converts an SVG path (absolute or relative M, L, H, V, C, Z) to PDF path operators. Other commands throw. */
export function svgPathToPdf(d: string): string {
  const tokens = d.match(/[a-zA-Z]|-?\d*\.?\d+(?:e[-+]?\d+)?/g) ?? [];
  const out: string[] = [];
  let i = 0;
  let cmd = '';
  let x = 0;
  let y = 0;
  let startX = 0;
  let startY = 0;
  const num = () => {
    const v = Number(tokens[i++]);
    if (Number.isNaN(v)) throw new Error('Bad SVG path number');
    return v;
  };
  const pt = (px: number, py: number) => `${px.toFixed(3)} ${py.toFixed(3)}`;
  while (i < tokens.length) {
    if (/[a-zA-Z]/.test(tokens[i]!)) cmd = tokens[i++]!;
    else if (cmd === 'M') cmd = 'L';
    else if (cmd === 'm') cmd = 'l';
    const rel = cmd === cmd.toLowerCase() && cmd !== 'Z' && cmd !== 'z';
    switch (cmd.toUpperCase()) {
      case 'M': { const nx = num() + (rel ? x : 0); const ny = num() + (rel ? y : 0); x = startX = nx; y = startY = ny; out.push(`${pt(x, y)} m`); break; }
      case 'L': { x = num() + (rel ? x : 0); y = num() + (rel ? y : 0); out.push(`${pt(x, y)} l`); break; }
      case 'H': { x = num() + (rel ? x : 0); out.push(`${pt(x, y)} l`); break; }
      case 'V': { y = num() + (rel ? y : 0); out.push(`${pt(x, y)} l`); break; }
      case 'C': {
        const x1 = num() + (rel ? x : 0); const y1 = num() + (rel ? y : 0);
        const x2 = num() + (rel ? x : 0); const y2 = num() + (rel ? y : 0);
        const nx = num() + (rel ? x : 0); const ny = num() + (rel ? y : 0);
        out.push(`${pt(x1, y1)} ${pt(x2, y2)} ${pt(nx, ny)} c`);
        x = nx; y = ny;
        break;
      }
      case 'Z': x = startX; y = startY; out.push('h'); break;
      default: throw new Error(`Unsupported SVG path command ${cmd}`);
    }
  }
  return out.join(' ');
}

interface Page {
  ops: string[];
}

export class PdfDocument {
  readonly pageWidth = A4.width;
  readonly pageHeight = A4.height;
  private pages: Page[] = [{ ops: [] }];

  private get page() {
    return this.pages[this.pages.length - 1]!;
  }

  addPage() {
    this.pages.push({ ops: [] });
  }

  get pageCount() {
    return this.pages.length;
  }

  /** Text with its baseline at (x, y); y is measured from the top of the page. */
  text(text: string, x: number, y: number, opts: { size?: number; bold?: boolean; align?: 'left' | 'right'; gray?: number; rgb?: [number, number, number] } = {}) {
    const size = opts.size ?? 10;
    const bold = !!opts.bold;
    const width = textWidth(latin1(text), size, bold);
    const left = opts.align === 'right' ? x - width : x;
    const fill = opts.rgb ? `${opts.rgb.join(' ')} rg` : `${opts.gray ?? 0} g`;
    this.page.ops.push(`BT /${bold ? 'F2' : 'F1'} ${size} Tf ${fill} ${left.toFixed(2)} ${(A4.height - y).toFixed(2)} Td (${escapePdf(text)}) Tj ET`);
  }

  /** A filled rectangle with its top-left at (x, y), in an RGB colour (0-1 each). */
  rect(x: number, y: number, width: number, height: number, rgb: [number, number, number]) {
    this.page.ops.push(`q ${rgb.join(' ')} rg ${x.toFixed(2)} ${(A4.height - y - height).toFixed(2)} ${width.toFixed(2)} ${height.toFixed(2)} re f Q`);
  }

  /** Draws an SVG path with its top-left at (x, y), scaled by `scale`, filled with an RGB colour (0-1 each). */
  svgPath(d: string, x: number, y: number, scale: number, rgb: [number, number, number]) {
    this.page.ops.push(`q ${scale} 0 0 ${-scale} ${x.toFixed(3)} ${(A4.height - y).toFixed(3)} cm ${rgb.join(' ')} rg ${svgPathToPdf(d)} f Q`);
  }

  /** A horizontal rule. */
  rule(x1: number, x2: number, y: number, gray = 0.8) {
    this.page.ops.push(`${gray} G 0.6 w ${x1.toFixed(2)} ${(A4.height - y).toFixed(2)} m ${x2.toFixed(2)} ${(A4.height - y).toFixed(2)} l S`);
  }

  /** The finished file. */
  build(info: { title: string; author?: string; created?: Date }): Buffer {
    const objects: string[] = [];
    const add = (body: string) => {
      objects.push(body);
      return objects.length; // object number (1-based)
    };
    const catalog = add('');
    const pagesRoot = add('');
    const f1 = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
    const f2 = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');
    const pageIds: number[] = [];
    for (const page of this.pages) {
      const content = page.ops.join('\n');
      const contentId = add(`<< /Length ${Buffer.byteLength(content, 'latin1')} >>\nstream\n${content}\nendstream`);
      pageIds.push(add(`<< /Type /Page /Parent ${pagesRoot} 0 R /MediaBox [0 0 ${A4.width} ${A4.height}] /Resources << /Font << /F1 ${f1} 0 R /F2 ${f2} 0 R >> >> /Contents ${contentId} 0 R >>`));
    }
    objects[catalog - 1] = `<< /Type /Catalog /Pages ${pagesRoot} 0 R >>`;
    objects[pagesRoot - 1] = `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pageIds.length} >>`;
    const d = info.created ?? new Date(0);
    const stamp = `D:${d.toISOString().replace(/[-:T]/g, '').slice(0, 14)}Z`;
    const infoId = add(`<< /Title (${escapePdf(info.title)}) /Producer (RootsLocker) /Author (${escapePdf(info.author ?? 'RootsLocker')}) /CreationDate (${stamp}) >>`);

    let out = '%PDF-1.4\n';
    const offsets: number[] = [];
    objects.forEach((body, i) => {
      offsets.push(Buffer.byteLength(out, 'latin1'));
      out += `${i + 1} 0 obj\n${body}\nendobj\n`;
    });
    const xref = Buffer.byteLength(out, 'latin1');
    out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
    out += `trailer\n<< /Size ${objects.length + 1} /Root ${catalog} 0 R /Info ${infoId} 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
    return Buffer.from(out, 'latin1');
  }
}
