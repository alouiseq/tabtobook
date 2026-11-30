import { describe, it, expect } from 'vitest';
import { slugify, sniffImageType, stripInvalidXmlChars, normalizeLang, isRtlLang, bytesToBase64, base64ToBytes } from '../src/core/util';

describe('util', () => {
  it('slugifies titles for file names', () => {
    expect(slugify('Hello, World: Ça va?')).toBe('hello-world-ca-va');
    expect(slugify('***')).toBe('article');
    expect(slugify('日本語のタイトル')).toBe('日本語のタイトル');
  });
  it('sniffs image types', () => {
    expect(sniffImageType(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))).toBe('image/jpeg');
    expect(sniffImageType(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0]))).toBe('image/png');
    expect(sniffImageType(new TextEncoder().encode('RIFF1234WEBPVP8 '))).toBe('image/webp');
    expect(sniffImageType(new TextEncoder().encode('<svg xmlns="x"></svg>'))).toBe('image/svg+xml');
    expect(sniffImageType(new TextEncoder().encode('<html>'))).toBeNull();
  });
  it('strips XML-invalid control characters', () => {
    expect(stripInvalidXmlChars('a\u0000b\u000bc\td')).toBe('abc\td');
  });
  it('normalizes language tags', () => {
    expect(normalizeLang('pt_BR')).toBe('pt-BR');
    expect(normalizeLang('')).toBe('en');
  });
  it('detects right-to-left languages and scripts', () => {
    for (const l of ['ar', 'ar-EG', 'he', 'iw', 'fa', 'fa-IR', 'ur', 'ps', 'yi', 'ckb', 'dv', 'ug', 'sd', 'ku-Arab', 'pa-Arab', 'az-Arab', 'AR', 'he_IL'])
      expect(isRtlLang(l), l).toBe(true);
    for (const l of ['en', 'en-US', 'ja', 'zh-Hant', 'ku', 'ku-Latn', 'az', 'pa', 'ar-Latn', 'sr-Cyrl', 'arn', '', null, undefined])
      expect(isRtlLang(l as string), String(l)).toBe(false);
  });
  it('round-trips base64', () => {
    const b = new Uint8Array(70000).map((_, i) => i % 251);
    expect(base64ToBytes(bytesToBase64(b))).toEqual(b);
  });
});
