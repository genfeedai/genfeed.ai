import { VoiceProvider } from '@genfeedai/contracts';
import { MODEL_KEYS } from '@genfeedai/contracts/constants';
import type { HeyGenAvatarRef } from '@genfeedai/contracts/interfaces/integrations/heygen.interface';
import { describe, expect, it } from 'vitest';
import {
  buildStudioAvatarRequest,
  buildStudioAvatarSpeechRequest,
} from './studio-avatar-request';
import { getDefaultStudioPlaygroundSettings } from './studio-playground-settings';
import { sanitizeStudioPlaygroundSettings } from './studio-playground-storage';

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

describe('narration heard first', () => {
  const voiceRef = {
    externalVoiceId: 'voice-1',
    provider: VoiceProvider.ELEVENLABS,
    source: 'catalog' as const,
  };
  const heard = {
    ...getDefaultStudioPlaygroundSettings('avatar'),
    avatarAudio: {
      ingredientId: 'narration-1',
      script: 'Hello',
      url: 'https://assets.test/narration.mp3',
      voiceId: 'voice-1',
    },
    voiceId: 'voice-1',
    voiceRef,
  };

  it('quotes and renders the scene instead of the native look, reusing the saved take after reloading', () => {
    const avatarSceneUrl = 'https://assets.test/scene.jpg';
    const draft = sanitizeStudioPlaygroundSettings('avatar', {
      ...heard,
      avatarSceneUrl,
      avatarRef: {
        ...look(['heygen-avatar-6']),
        source: 'heygen-look',
        lookId: 'native',
        connection: {},
      },
    });
    expect(draft.avatarRef?.lookId).toBe('native');
    const request = buildStudioAvatarRequest(draft, 'Hello', '');
    expect(request).toMatchObject({
      photoUrl: avatarSceneUrl,
      text: 'Hello',
      audioIngredientId: 'narration-1',
    });
    expect(request.avatarRef).toBeUndefined();
    expect(request.motion).toBeUndefined();
    expect(
      buildStudioAvatarRequest(
        { ...draft, avatarSceneUrl: undefined },
        'Hello',
        '',
      ).avatarRef,
    ).toEqual(draft.avatarRef);
    expect(buildStudioAvatarRequest(draft, 'New text', '')).toMatchObject({
      voiceId: 'voice-1',
      photoUrl: avatarSceneUrl,
    });
  });
  it('renders the exact audio that was heard, without a voice the API refuses beside it', () => {
    const request = buildStudioAvatarRequest(heard, 'Hello', '');

    expect(request).toMatchObject({
      audioIngredientId: 'narration-1',
      text: 'Hello',
    });
    expect(request).not.toHaveProperty('voiceId');
    expect(request).not.toHaveProperty('voiceProvider');
    expect(request).not.toHaveProperty('voiceRef');
  });

  it.each([
    ['script', heard, 'Hello again'],
    ['voice', { ...heard, voiceId: 'voice-2' }, 'Hello'],
  ])(
    'speaks afresh once the %s changed since listening',
    (_name, settings, script) => {
      const request = buildStudioAvatarRequest(settings, script, '');

      expect(request).not.toHaveProperty('audioIngredientId');
      expect(request).toMatchObject({
        text: script,
        voiceId: settings.voiceId,
      });
    },
  );

  it('has nothing to speak without a script or a voice', () => {
    expect(buildStudioAvatarSpeechRequest(heard, '')).toBeNull();
    expect(
      buildStudioAvatarSpeechRequest({ ...heard, voiceId: undefined }, 'Hello'),
    ).toBeNull();
    expect(buildStudioAvatarSpeechRequest(heard, 'Hello')).toMatchObject({
      text: 'Hello',
      voiceId: 'voice-1',
      voiceProvider: VoiceProvider.ELEVENLABS,
    });
  });
});
