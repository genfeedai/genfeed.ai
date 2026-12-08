import { CreateMusicDto } from '@api/collections/musics/dto/create-music.dto';
import {
  buildMusicDirection,
  resolveRawMusicDispatchPrompt,
} from '@api/collections/musics/services/music-generation-direction.util';
import { describe, expect, it } from 'vitest';

describe('music-generation-direction.util', () => {
  it('extracts humanized locked music slots and binding enhancer lines', () => {
    const dto = Object.assign(new CreateMusicDto(), {
      avoid: ['harsh-distortion'],
      duration: 30,
      genre: 'indie-electronic',
      instrumental: true,
      instruments: ['analog-synths', 'crisp electronic drums'],
      intent: 'Product launch trailer soundtrack',
      mood: 'uplifting',
      structure: '4-bar intro building to hook',
      tempo: '118 BPM',
      text: 'upbeat launch music',
    });

    const direction = buildMusicDirection(dto);
    expect(direction.lockedSlots).toEqual({
      avoid: ['harsh distortion'],
      genre: 'indie electronic',
      instruments: ['analog synths', 'crisp electronic drums'],
      intent: 'Product launch trailer soundtrack',
      mood: 'uplifting',
      structure: '4-bar intro building to hook',
      tempo: '118 BPM',
      vocals: 'Instrumental only',
    });
    expect(direction.enhancer).toEqual({
      durationSeconds: 30,
      lines: [
        'Genre: indie electronic',
        'Mood: uplifting',
        'Tempo: 118 BPM',
        'Instruments: analog synths, crisp electronic drums',
        'Structure: 4-bar intro building to hook',
        'Vocals: Instrumental only',
      ],
    });
  });

  it('compiles explicit structured picks in raw mode and strips intent', () => {
    const dto = Object.assign(new CreateMusicDto(), {
      genre: 'lo-fi-beats',
      intent: 'Internal trailer test',
      tempo: '85 BPM',
      text: 'rainy night coding session',
    });
    const prompt = resolveRawMusicDispatchPrompt(dto, {
      appliedPacks: [],
      brandId: 'brand-1',
      brandMode: 'raw',
      enhancedPrompt: dto.text,
      originalPrompt: dto.text,
      source: 'request',
      status: 'skipped',
      structuredPrompt: {
        assetType: 'music',
        genre: 'lo fi beats',
        intent: 'Internal trailer test',
        tempo: '85 BPM',
      },
    });
    expect(prompt).toBe('rainy night coding session. Lo fi beats, 85 BPM.');
    expect(prompt).not.toContain('Internal trailer test');
  });
});
