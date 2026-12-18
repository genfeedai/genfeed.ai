// @vitest-environment node

import {
  MARKETING_OG_CARDS,
  type MarketingOgCard,
} from '@data/marketing-og.data';
import { renderMarketingOg } from '@web-components/og/marketing-og';
import sharp from 'sharp';
import { afterEach, describe, expect, it, vi } from 'vitest';

describe('marketing OG images', () => {
  afterEach(() => vi.unstubAllGlobals());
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
      const jpg = await sharp({
        create: {
          width: 1200,
          height: 630,
          channels: 3,
          background: '#1250af',
        },
      })
        .jpeg()
        .toBuffer();
      const fetchScene = vi.fn().mockResolvedValue(
        new Response(new Uint8Array(jpg), {
          headers: { 'Content-Type': 'image/jpeg' },
        }),
      );
      vi.stubGlobal('fetch', fetchScene);
      const response = await renderMarketingOg(kind);
      expect(fetchScene).toHaveBeenCalledWith(
        `https://cdn.genfeed.ai/assets/og/giants/${MARKETING_OG_CARDS[kind].artwork}.jpg`,
        expect.objectContaining({ next: { revalidate: 3600 } }),
      );
      const png = Buffer.from(await response.arrayBuffer());

      const { data } = await sharp(png)
        .extract({ left: 1100, top: 50, width: 1, height: 1 })
        .removeAlpha()
        .raw()
        .toBuffer({ resolveWithObject: true });
      expect(Math.abs(data[0] - 18)).toBeLessThan(3);
      expect(response.headers.get('content-type')).toBe('image/png');
      expect(response.headers.get('cache-control')).toContain('max-age=3600');
      expect(png.subarray(1, 4).toString()).toBe('PNG');
      expect(png.readUInt32BE(16)).toBe(1200);
      expect(png.readUInt32BE(20)).toBe(630);
    },
  );

  it.each(['offline', 'missing', 'html'])(
    'keeps a readable fallback when the CDN is %s',
    async (failure) => {
      const fetchScene = vi.fn();
      if (failure === 'offline')
        fetchScene.mockRejectedValue(new Error('offline'));
      else
        fetchScene.mockResolvedValue(
          new Response('unavailable', {
            status: failure === 'missing' ? 404 : 200,
          }),
        );
      vi.stubGlobal('fetch', fetchScene);
      const response = await renderMarketingOg('x');
      expect(response.headers.get('cache-control')).toBe('no-store');
      const png = Buffer.from(await response.arrayBuffer());
      expect(png.subarray(1, 4).toString()).toBe('PNG');
      expect(png.readUInt32BE(16)).toBe(1200);
    },
  );
});
