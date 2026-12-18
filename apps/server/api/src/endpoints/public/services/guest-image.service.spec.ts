import type { CacheService } from '@api/services/cache/cache.service';
import type { ConfigService } from '@libs/config/config.service';
import { afterEach, expect, it, vi } from 'vitest';
import {
  readDeviceCheckKey,
  redeemTrial,
  renderGuestImage,
} from './guest-image.service';

const send = vi.hoisted(() => vi.fn());
vi.mock('@aws-sdk/client-ssm', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@aws-sdk/client-ssm')>()),
  SSMClient: class {
    send = send;
  },
}));

afterEach(() => {
  send.mockReset();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

it('reads only the encrypted trial key with the API task identity in hosted mode', async () => {
  vi.stubEnv('GENFEED_CLOUD', 'true');
  const key = {
    teamId: '0123456789',
    keyId: 'ABCDEFGHIJ',
    privateKey: 'fixture',
  };
  send.mockResolvedValue({
    Parameter: { Type: 'SecureString', Value: JSON.stringify(key) },
  });
  await expect(readDeviceCheckKey()).resolves.toEqual(key);
  expect(send.mock.calls[0][0].input).toEqual({
    Name: '/genfeed/devicecheck/production',
    WithDecryption: true,
  });
});

it.each([undefined, { Type: 'String', Value: '{}' }])(
  'refuses missing or plaintext hosted parameters',
  async (Parameter) => {
    vi.stubEnv('GENFEED_CLOUD', 'true');
    send.mockResolvedValue({ Parameter });
    await expect(readDeviceCheckKey()).rejects.toThrow(
      'DeviceCheck unavailable',
    );
  },
);

it('refuses the trial when the key client cannot load, and tries the load again', async () => {
  vi.stubEnv('GENFEED_CLOUD', 'true');
  const request = vi.fn();
  vi.stubGlobal('fetch', request);
  vi.resetModules();
  vi.doMock('@aws-sdk/client-ssm', () => {
    throw new Error('client failed to load');
  });
  const { GuestImageService } = await import('./guest-image.service');
  const withLock = vi.fn();
  const service = new GuestImageService(
    { withLock } as unknown as CacheService,
    { get: () => 'fake' } as unknown as ConfigService,
  );
  const unavailable = 'The free image is unavailable right now.';
  await expect(service.generate('device', 'flowers')).rejects.toThrow(
    unavailable,
  );
  expect(send).not.toHaveBeenCalled();

  vi.doMock('@aws-sdk/client-ssm', () => ({
    GetParameterCommand: class {},
    SSMClient: class {
      send = send;
    },
  }));
  send.mockResolvedValue({ Parameter: undefined });
  await expect(service.generate('device', 'flowers')).rejects.toThrow(
    unavailable,
  );
  expect(send).toHaveBeenCalledTimes(1);

  // Neither Apple nor the paid provider was called, and no trial was redeemed.
  expect(request).not.toHaveBeenCalled();
  expect(withLock).not.toHaveBeenCalled();
});

it('refuses repeat redemption without submitting a paid request', async () => {
  const render = vi.fn();
  await expect(
    redeemTrial(async () => ({ bit0: true, bit1: false }), render),
  ).rejects.toThrow('used');
  expect(render).not.toHaveBeenCalled();
});
it('marks a delivered image without clearing the unrelated bit', async () => {
  let state = { bit0: false, bit1: true };
  const check = async (next?: typeof state) => {
    if (next) state = next;
    return state;
  };
  await expect(redeemTrial(check, async () => 'preview')).resolves.toEqual({
    imageUrl: 'preview',
  });
  expect(state).toEqual({ bit0: true, bit1: true });
});
it('fails closed on unavailable eligibility and does not consume a failed render', async () => {
  const check = vi.fn().mockResolvedValue({ bit0: false, bit1: false });
  await expect(
    redeemTrial(check, async () => {
      throw new Error('offline');
    }),
  ).rejects.toThrow('offline');
  expect(check).toHaveBeenCalledTimes(1);
  const render = vi.fn();
  await expect(
    redeemTrial(async () => {
      throw new Error('invalid');
    }, render),
  ).rejects.toThrow('invalid');
  expect(render).not.toHaveBeenCalled();
});
it('does not deliver an image when Apple refuses the update', async () => {
  const check = vi
    .fn()
    .mockResolvedValueOnce({ bit0: false, bit1: false })
    .mockRejectedValueOnce(new Error('unavailable'));
  await expect(redeemTrial(check, async () => 'preview')).rejects.toThrow(
    'unavailable',
  );
});
it('fixes the provider, output count and safety settings', async () => {
  const request = vi.fn().mockResolvedValue(
    Response.json({
      images: [{ url: 'https://v3.fal.media/image.jpg' }],
      has_nsfw_concepts: [false],
    }),
  );
  vi.stubGlobal('fetch', request);
  expect(await renderGuestImage('flowers', 'fake')).toBe(
    'https://v3.fal.media/image.jpg',
  );
  expect(request.mock.calls[0][0]).toBe('https://fal.run/fal-ai/flux/schnell');
  expect(JSON.parse(request.mock.calls[0][1].body)).toEqual({
    prompt: 'flowers',
    num_images: 1,
    num_inference_steps: 4,
    enable_safety_checker: true,
    image_size: 'square_hd',
  });
});
it('rejects unsafe output', async () => {
  vi.stubGlobal('fetch', async () =>
    Response.json({
      images: [{ url: 'https://v3.fal.media/image.jpg' }],
      has_nsfw_concepts: [true],
    }),
  );
  await expect(renderGuestImage('flowers', 'fake')).rejects.toThrow();
});
