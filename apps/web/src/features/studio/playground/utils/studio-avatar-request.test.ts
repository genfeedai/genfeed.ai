import { MODEL_KEYS } from '@genfeedai/contracts/constants';
import type { HeyGenAvatarRef } from '@genfeedai/contracts/interfaces/integrations/heygen.interface';
import { describe, expect, it } from 'vitest';
import { buildStudioAvatarRequest } from './studio-avatar-request';
import { getDefaultStudioPlaygroundSettings } from './studio-playground-settings';

const look = (supportedEngines: string[]) =>
  ({ avatarType: 'digital_twin', supportedEngines }) as HeyGenAvatarRef;

const settings = {
  ...getDefaultStudioPlaygroundSettings('avatar'),
  aspectRatio: '16:9',
  avatarDelivery: 'energetic' as const,
  resolution: '2k',
};

describe('buildStudioAvatarRequest', () => {
  it('sends the chosen delivery, 2K and format for an Avatar 6 look on Auto', () => {
    expect(
      buildStudioAvatarRequest(
        { ...settings, avatarRef: look(['avatar_iv', 'heygen-avatar-6']) },
        'Hello',
        '',
      ),
    ).toMatchObject({
      aspectRatio: '16:9',
      motion: { expressiveness: 'default', prompt: expect.any(String) },
      resolution: '2k',
    });
  });

  it('sends them for a photo when Avatar 6 is chosen', () => {
    expect(
      buildStudioAvatarRequest(
        { ...settings, avatarPhotoUrl: 'https://assets.test/photo.jpg' },
        'Hello',
        MODEL_KEYS.HEYGEN_AVATAR_6,
      ),
    ).toMatchObject({ motion: expect.any(Object), resolution: '2k' });
  });

  it.each([
    ['a photo on Auto', undefined, ''],
    ['a look without Avatar 6', look(['avatar_iv']), ''],
    [
      'Avatar V',
      look(['avatar_iv', 'avatar_v', 'heygen-avatar-6']),
      MODEL_KEYS.HEYGEN_AVATAR_V,
    ],
  ])(
    'leaves out delivery and 2K, which the API refuses, for %s',
    (_name, avatarRef, modelKey) => {
      const request = buildStudioAvatarRequest(
        { ...settings, avatarRef },
        'Hello',
        modelKey,
      );

      expect(request.aspectRatio).toBe('16:9');
      expect(request).not.toHaveProperty('motion');
      expect(request).not.toHaveProperty('resolution');
    },
  );

  it('sends no direction for the natural default', () => {
    const request = buildStudioAvatarRequest(
      {
        ...getDefaultStudioPlaygroundSettings('avatar'),
        avatarRef: look(['heygen-avatar-6']),
      },
      'Hello',
      '',
    );

    expect(request.aspectRatio).toBe('9:16');
    expect(request).not.toHaveProperty('motion');
    expect(request).not.toHaveProperty('resolution');
  });
});
