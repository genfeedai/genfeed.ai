import {
  isUntypedImageUrl,
  probeImageMimeType,
} from '@api/collections/brands/utils/brand-kit-image-probe.util';
import { describe, expect, it, vi } from 'vitest';

const PNG = new Blob([
  Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]),
]);

function respond(body: BodyInit, init: ResponseInit = {}) {
  return vi.fn().mockResolvedValue(new Response(body, init));
}

describe('isUntypedImageUrl', () => {
  it('flags a URL with no extension and no MIME type', () => {
    expect(
      isUntypedImageUrl({ url: 'https://example.com/opengraph-image?x=1' }),
    ).toBe(true);
  });

  it('leaves a typed or extension-bearing candidate alone', () => {
    expect(isUntypedImageUrl({ url: 'https://example.com/banner.PNG' })).toBe(
      false,
    );
    expect(
      isUntypedImageUrl({ mimeType: 'image/png', url: 'https://x.test/a' }),
    ).toBe(false);
    expect(isUntypedImageUrl({})).toBe(false);
  });
});

describe('probeImageMimeType', () => {
  it('reads the image type the response is served as', async () => {
    const fetchImpl = respond(PNG, {
      headers: { 'content-type': 'image/png' },
    });
    await expect(
      probeImageMimeType('https://example.com/og', fetchImpl),
    ).resolves.toBe('image/png');
  });

  it('refuses bytes served without an image type, which storage would not treat as an image', async () => {
    const fetchImpl = respond(PNG, {
      headers: { 'content-type': 'application/octet-stream' },
    });
    await expect(
      probeImageMimeType('https://example.com/og', fetchImpl),
    ).resolves.toBeUndefined();
  });

  it('accepts an SVG from its Content-Type', async () => {
    const fetchImpl = respond('<svg/>', {
      headers: { 'content-type': 'image/svg+xml; charset=utf-8' },
    });
    await expect(
      probeImageMimeType('https://example.com/logo', fetchImpl),
    ).resolves.toBe('image/svg+xml');
  });

  it('refuses a page that is not an image', async () => {
    const fetchImpl = respond('<html></html>', {
      headers: { 'content-type': 'text/html' },
    });
    await expect(
      probeImageMimeType('https://example.com/page', fetchImpl),
    ).resolves.toBeUndefined();
  });

  it('refuses an error response and a failed request', async () => {
    await expect(
      probeImageMimeType('https://example.com/x', respond('', { status: 404 })),
    ).resolves.toBeUndefined();
    await expect(
      probeImageMimeType(
        'https://example.com/x',
        vi.fn().mockRejectedValue(new Error('blocked')),
      ),
    ).resolves.toBeUndefined();
  });
});
