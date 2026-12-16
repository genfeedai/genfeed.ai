import { VoiceSerializer } from '@serializers/index';
import { describe, expect, it } from 'vitest';

describe('VoiceSerializer', () => {
  it('reports the provider of a saved voice', () => {
    const result = VoiceSerializer.serialize({
      id: 'saved-voice',
      voiceProvider: 'ELEVENLABS',
    });

    expect(result).toHaveProperty('data.attributes.provider', 'ELEVENLABS');
  });
});
