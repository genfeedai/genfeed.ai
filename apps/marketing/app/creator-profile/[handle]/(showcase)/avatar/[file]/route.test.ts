import sharp from 'sharp';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const getPublicBrandBySlug = vi.hoisted(() => vi.fn());

vi.mock('@creator/(showcase)/creator-loader', () => ({ getPublicBrandBySlug }));

import { GET } from './route';

const fetchMock = vi.fn();

async function request(file: string): Promise<Response> {
  return await GET(new Request('https://genfeed.ai/'), {
    params: Promise.resolve({ file, handle: 'shayla' }),
  });
}

describe('creator avatar route', () => {
  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
    getPublicBrandBySlug.mockReset().mockResolvedValue({
      logo: { id: 'logo-1' },
      logoUrl: 'https://cdn.genfeed.ai/logos/logo-1?Expires=1',
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('serves the logo as a small WebP the CDN can keep', async () => {
    const png = await sharp({
      create: { background: '#336699', channels: 3, height: 1254, width: 1254 },
    })
      .png()
      .toBuffer();
    fetchMock.mockResolvedValue(
      new Response(new Uint8Array(png), {
        headers: { 'content-type': 'image/png' },
      }),
    );

    const response = await request('logo-1.webp');
    const meta = await sharp(
      Buffer.from(await response.arrayBuffer()),
    ).metadata();

    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toContain('s-maxage=604800');
    expect(meta).toMatchObject({ format: 'webp', width: 256 });
  });

  it('serves nothing but the logo the public brand shows now', async () => {
    expect((await request('old-logo.webp')).status).toBe(404);
    expect((await request('logo-1.png')).status).toBe(404);

    getPublicBrandBySlug.mockResolvedValue({ logo: { id: 'logo-1' } });
    expect((await request('logo-1.webp')).status).toBe(404);

    getPublicBrandBySlug.mockResolvedValue(null);
    expect((await request('undefined.webp')).status).toBe(404);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('never fetches a logo outside the media hosts', async () => {
    getPublicBrandBySlug.mockResolvedValue({
      logo: { id: 'logo-1' },
      logoUrl: 'https://internal.example.com/logo-1',
    });

    expect((await request('logo-1.webp')).status).toBe(404);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
