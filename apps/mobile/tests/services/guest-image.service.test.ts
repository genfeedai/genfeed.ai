import { afterEach, expect, it, vi } from 'vitest';
import { tryImage } from '@/services/guest-image.service';

const token = vi.hoisted(() => vi.fn());
vi.mock('expo', () => ({ requireOptionalNativeModule: () => ({ token }) }));
afterEach(() => vi.unstubAllGlobals());
it('never sends a guest request from an unsupported device', async () => {
  token.mockResolvedValue(null);
  const request = vi.fn();
  vi.stubGlobal('fetch', request);
  expect(await tryImage('hello')).toEqual({ status: 'unsupported' });
  expect(request).not.toHaveBeenCalled();
});
it('maps a server redemption to sign-in without a paid fallback', async () => {
  token.mockResolvedValue('test-device');
  const request = vi
    .fn()
    .mockResolvedValue(new Response(null, { status: 409 }));
  vi.stubGlobal('fetch', request);
  expect(await tryImage('flowers')).toEqual({ status: 'used' });
  expect(request).toHaveBeenCalledWith(
    'https://api.test.com/v1/public/guest-images',
    expect.objectContaining({
      body: JSON.stringify({ deviceToken: 'test-device', prompt: 'flowers' }),
    }),
  );
});
