import { EventTurnstileService } from '@api/events/event-turnstile.service';
import { of } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';

const PRODUCTION_CLOUD = {
  GENFEEDAI_API_PUBLIC_URL: 'https://api.genfeed.ai',
  NODE_ENV: 'production',
};

function createService(env: Record<string, string>, isHuman = true) {
  const error = vi.fn();
  const service = new EventTurnstileService(
    { get: (key: string) => env[key] } as never,
    { post: () => of({ data: { success: isHuman } }) } as never,
    { error, warn: vi.fn() } as never,
  );
  return { error, service };
}

describe('EventTurnstileService', () => {
  it.each([undefined, '', '  '])(
    'refuses and reports on hosted production when the key is %j',
    async (secret) => {
      const { error, service } = createService({
        ...PRODUCTION_CLOUD,
        ...(secret === undefined ? {} : { TURNSTILE_SECRET_KEY: secret }),
      });

      await expect(service.assertHuman('token')).rejects.toMatchObject({
        status: 503,
      });
      expect(error).toHaveBeenCalledWith(
        expect.stringContaining('TURNSTILE_SECRET_KEY'),
      );
    },
  );

  it.each([
    ['development', { GENFEED_CLOUD: 'true', NODE_ENV: 'development' }],
    [
      'a self-hosted install',
      {
        GENFEEDAI_API_PUBLIC_URL: 'https://api.example.com',
        NODE_ENV: 'production',
      },
    ],
  ])('skips the check without a key on %s', async (_name, env) => {
    await expect(
      createService(env).service.assertHuman(undefined),
    ).resolves.toBeUndefined();
  });

  it('with a key, accepts a verified visitor and refuses the rest', async () => {
    const env = { ...PRODUCTION_CLOUD, TURNSTILE_SECRET_KEY: 'secret' };

    await expect(
      createService(env).service.assertHuman('token'),
    ).resolves.toBeUndefined();
    await expect(
      createService(env).service.assertHuman(undefined),
    ).rejects.toMatchObject({ status: 400 });
    await expect(
      createService(env, false).service.assertHuman('token'),
    ).rejects.toMatchObject({ status: 400 });
  });
});
