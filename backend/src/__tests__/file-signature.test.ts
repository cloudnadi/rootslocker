import { describe, expect, it } from 'vitest';
import { detectFileType, matchesDeclaredType, typeFromKey } from '../lib/file-signature';

const bytes = (...b: number[]) => new Uint8Array(b);
const ascii = (s: string) => new Uint8Array([...s].map((c) => c.charCodeAt(0)));

export const SAMPLES = {
  jpeg: bytes(0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01),
  png: bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d),
  webp: new Uint8Array([...ascii('RIFF'), 0x24, 0x00, 0x00, 0x00, ...ascii('WEBP')]),
  pdf: ascii('%PDF-1.7\n%'),
  exe: bytes(0x4d, 0x5a, 0x90, 0x00, 0x03, 0x00, 0x00, 0x00, 0x04, 0x00, 0x00, 0x00), // "MZ" Windows executable
  html: ascii('<!doctype html><script>alert(1)</script>'),
  svg: ascii('<svg xmlns="http://www.w3.org/2000/svg"></svg>'),
};

describe('magic-number checker', () => {
  it.each([
    ['jpeg', 'image/jpeg'],
    ['png', 'image/png'],
    ['webp', 'image/webp'],
    ['pdf', 'application/pdf'],
  ] as const)('recognises a real %s', (name, type) => {
    expect(detectFileType(SAMPLES[name])).toBe(type);
    expect(matchesDeclaredType(type, SAMPLES[name])).toBe(true);
  });

  it.each(['exe', 'html', 'svg'] as const)('does not recognise %s as an allowed type', (name) => {
    expect(detectFileType(SAMPLES[name])).toBeUndefined();
  });

  it('rejects a type that disagrees with the bytes (PNG bytes declared as JPEG, HTML declared as PNG)', () => {
    expect(matchesDeclaredType('image/jpeg', SAMPLES.png)).toBe(false);
    expect(matchesDeclaredType('image/png', SAMPLES.html)).toBe(false);
    expect(matchesDeclaredType('image/jpeg', SAMPLES.exe)).toBe(false);
  });

  it('needs the whole signature: RIFF without WEBP (a WAV), a truncated PNG header, and empty input', () => {
    expect(detectFileType(new Uint8Array([...ascii('RIFF'), 0, 0, 0, 0, ...ascii('WAVE')]))).toBeUndefined();
    expect(detectFileType(bytes(0x89, 0x50, 0x4e, 0x47))).toBeUndefined();
    expect(detectFileType(bytes(0xff, 0xd8))).toBeUndefined();
    expect(detectFileType(new Uint8Array())).toBeUndefined();
  });

  it('reads the claimed type from a key extension', () => {
    expect(typeFromKey('customers/u1/references/abc.jpg')).toBe('image/jpeg');
    expect(typeFromKey('customers/u1/references/abc.PDF')).toBe('application/pdf');
    expect(typeFromKey('customers/u1/references/abc.exe')).toBeUndefined();
    expect(typeFromKey('customers/u1/references/abc')).toBeUndefined();
  });
});
