// @vitest-environment node
import fs from 'node:fs/promises';
import type { MarketingOgCard } from '@data/marketing-og.data';
import { renderMarketingOg } from '@web-components/og/marketing-og';
import { describe, expect, it, vi } from 'vitest';

describe('marketing OG images', () => {
  it.each([
    'default',
    'x',
    'claude',
    'codex',
    'mcp',
    'integration-wordpress',
    'card-0003',
    'claude--x-twitter',
    'vs--canva',
    'products',
    'product--storyboard',
    'product--agent',
  ] as MarketingOgCard[])(
    'renders a crawler-ready %s PNG with the real bundled fonts',
    async (kind) => {
      const response = await renderMarketingOg(kind);
      const png = Buffer.from(await response.arrayBuffer());

      expect(png.byteLength).toBeGreaterThan(100_000);
      expect(response.headers.get('content-type')).toBe('image/png');
      expect(response.headers.get('cache-control')).toContain('max-age=3600');
      expect(png.subarray(1, 4).toString()).toBe('PNG');
      expect(png.readUInt32BE(16)).toBe(1200);
      expect(png.readUInt32BE(20)).toBe(630);
    },
  );

  it('keeps a readable PNG if the file is unavailable', async () => {
    const read = vi
      .spyOn(fs, 'readFile')
      .mockRejectedValueOnce(new Error('missing scene'));
    try {
      const response = await renderMarketingOg('x');
      const png = Buffer.from(await response.arrayBuffer());
      expect(png.subarray(1, 4).toString()).toBe('PNG');
      expect(png.readUInt32BE(16)).toBe(1200);
    } finally {
      read.mockRestore();
    }
  });
});
