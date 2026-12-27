import { CreateMusicDto } from '@api/collections/musics/dto/create-music.dto';
import {
  buildMusicDirection,
  buildMusicPromptParts,
  fitMusicPrompt,
} from '@api/collections/musics/services/music-generation-direction.util';
import type { GenerationHarnessReceipt } from '@genfeedai/contracts/interfaces';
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

  describe('the parts of the prompt', () => {
    const receipt = (
      overrides: Partial<GenerationHarnessReceipt> = {},
    ): GenerationHarnessReceipt => ({
      appliedPacks: [],
      brandId: 'brand-1',
      enhancedPrompt: 'unused',
      originalPrompt: 'unused',
      source: 'brand',
      status: 'applied',
      ...overrides,
    });
    const dtoOf = (fields: Partial<CreateMusicDto>) =>
      Object.assign(new CreateMusicDto(), fields);

    it('adds the picks to the typed text and leaves the intent out', () => {
      const parts = buildMusicPromptParts(
        dtoOf({
          genre: 'lo-fi-beats',
          intent: 'Internal trailer test',
          tempo: '85 BPM',
          text: 'rainy night coding session',
        }),
        receipt({ status: 'skipped' }),
      );

      const own = 'rainy night coding session. Lo fi beats, 85 BPM.';
      expect(parts).toEqual({ enhanced: own, own });
    });

    it('keeps the typed text to the letter, words to sing included', () => {
      const text = 'CHORUS: {happy}\n<b>birthday</b>  Anna';

      expect(
        buildMusicPromptParts(dtoOf({ mood: 'joyful', text }), receipt()).own,
      ).toBe(`${text}. Joyful mood.`);
    });

    it('keeps a style chosen next to a genre', () => {
      expect(
        buildMusicPromptParts(
          dtoOf({ genre: 'house', style: '80s-retro', text: 'a song' }),
          receipt(),
        ).own,
      ).toBe('a song. House. Style: 80s retro.');
    });

    it('adds what enhancement filled in after the typed text', () => {
      const parts = buildMusicPromptParts(
        dtoOf({ genre: 'jazz', text: 'a song for Anna' }),
        receipt({
          brandSound: 'Tone: warm.',
          slotProvenance: { genre: 'user', tempo: 'enhanced' },
          structuredPrompt: {
            assetType: 'music',
            genre: 'jazz',
            tempo: '90 BPM',
          },
        }),
      );

      expect(parts).toEqual({
        brandSound: 'Tone: warm.',
        enhanced: 'a song for Anna. Jazz, 90 BPM.',
        own: 'a song for Anna. Jazz.',
      });
    });

    it('does not repeat the text when enhancement changed nothing', () => {
      const parts = buildMusicPromptParts(
        dtoOf({ text: 'a song' }),
        receipt({ enhancedPrompt: 'a song' }),
      );

      expect(parts.enhanced).toBe('a song');
    });
  });

  describe('fitting the prompt to the limit', () => {
    const parts = {
      brandSound: 'Tone: warm. Soft drums.',
      enhanced: 'a song. Jazz, 90 BPM.',
      own: 'a song. Jazz.',
    };
    const whole = `${parts.enhanced}\n\n${parts.brandSound}`;

    it.each([
      ['everything without a limit', undefined, whole],
      ['everything at exactly the limit', whole.length, whole],
      [
        'whole brand sentences only',
        whole.length - 1,
        `${parts.enhanced}\n\nTone: warm.`,
      ],
      ['no brand', parts.enhanced.length, parts.enhanced],
      ['no enhancement', parts.enhanced.length - 1, parts.own],
      ['the person part in full, even over the limit', 3, parts.own],
    ])('sends %s', (_label, limit, prompt) => {
      expect(fitMusicPrompt(parts, limit).prompt).toBe(prompt);
    });

    it('still adds brand sound when only the enhancement is too long', () => {
      expect(
        fitMusicPrompt({ ...parts, enhanced: 'x'.repeat(60) }, 40).prompt,
      ).toBe(`${parts.own}\n\n${parts.brandSound}`);
    });

    it('reports the brand sound it kept', () => {
      expect(fitMusicPrompt(parts, whole.length - 1).brandSound).toBe(
        'Tone: warm.',
      );
      expect(
        fitMusicPrompt(parts, parts.own.length).brandSound,
      ).toBeUndefined();
    });
  });
});
