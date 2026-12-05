import { runVideoGenerationBrief } from '@api/services/generation-brief/run-video-generation-brief';
import { PRUNAAI_P_VIDEO_MODEL_KEY } from '@genfeedai/contracts/api-types/contracts/video-generation-capability-profile.contract';
import { MODEL_KEYS } from '@genfeedai/contracts/constants';
import { describe, expect, it } from 'vitest';

describe('runVideoGenerationBrief', () => {
  it('preserves ordered image, video and audio arrays together', () => {
    const result = runVideoGenerationBrief({
      model: MODEL_KEYS.REPLICATE_MINIMAX_H3,
      objective: 'Synthetic multimodal fixture',
      surface: 'studio',
      width: 1920,
      height: 1080,
      referenceIds: ['frame', 'person'],
      videoReferenceIds: ['driver'],
      audioReferenceIds: ['voice-1', 'voice-2'],
    });
    expect(result.dispatch).toMatchObject({
      reference_image_urls: ['frame', 'person'],
      reference_video_urls: ['driver'],
      reference_audio_urls: ['voice-1', 'voice-2'],
    });
    expect(result.dispatch).not.toHaveProperty('first_frame_image');
    expect(result.dispatch).not.toHaveProperty('generate_audio');
  });
  it.each([MODEL_KEYS.REPLICATE_PRUNAAI_P_VIDEO, 'unregistered/model'])(
    'rejects audio on unsupported %s before compilation/exemption',
    (model) => {
      expect(() =>
        runVideoGenerationBrief({
          model,
          objective: 'test',
          surface: 'studio',
          width: 1920,
          height: 1080,
          audioReferenceIds: ['voice'],
        }),
      ).toThrow('does not support audio references');
    },
  );
  it('carries the subject and its motion into the brief and the compiled prompt', () => {
    const result = runVideoGenerationBrief({
      durationSeconds: 5,
      height: 1080,
      model: MODEL_KEYS.REPLICATE_PRUNAAI_P_VIDEO,
      motion: 'Action: walking through rain',
      objective: 'Neon street at night',
      subjects: ['a courier'],
      surface: 'studio',
      width: 1920,
    });

    expect(result.brief?.intent.subjects).toEqual(['a courier']);
    expect(result.brief?.intent.motion).toBe('Action: walking through rain');
    expect(String(result.dispatch?.prompt)).toContain('a courier');
    expect(String(result.dispatch?.prompt)).toContain('walking through rain');
  });

  it('stamps the originating surface on compiled evidence (#3469)', () => {
    const result = runVideoGenerationBrief({
      durationSeconds: 5,
      height: 1080,
      model: MODEL_KEYS.REPLICATE_PRUNAAI_P_VIDEO,
      objective: 'a product spinning on a table',
      surface: 'studio',
      width: 1920,
    });

    expect(result.evidence).toMatchObject({
      modelKey: PRUNAAI_P_VIDEO_MODEL_KEY,
      status: 'compiled',
      surface: 'studio',
    });
  });

  it('produces equivalent video briefs across surfaces', () => {
    const input = {
      durationSeconds: 5,
      height: 1080,
      model: MODEL_KEYS.REPLICATE_PRUNAAI_P_VIDEO,
      objective: 'a product spinning on a table',
      width: 1920,
    };

    const studio = runVideoGenerationBrief({ ...input, surface: 'studio' });
    const schedule = runVideoGenerationBrief({
      ...input,
      surface: 'schedule',
    });

    expect(studio.brief).toEqual(schedule.brief);
    expect(studio.dispatch).toEqual(schedule.dispatch);
    expect(studio.evidence.surface).toBe('studio');
    expect(schedule.evidence.surface).toBe('schedule');
  });

  it('compiles Seedance native extension with the requested duration and extend evidence', () => {
    const result = runVideoGenerationBrief({
      actionVerb: 'extend',
      durationSeconds: 8,
      height: 1080,
      model: MODEL_KEYS.REPLICATE_BYTEDANCE_SEEDANCE_2_5,
      objective: 'Continue the shot into the next room',
      surface: 'workflow',
      videoReferenceIds: ['source-video-1'],
      width: 1920,
    });

    expect(result.dispatch).toMatchObject({
      aspect_ratio: 'adaptive',
      duration: 8,
      reference_videos: ['source-video-1'],
    });
    expect(result.evidence).toMatchObject({
      actionVerb: 'extend',
      dispatchMode: 'native',
    });
    expect(result.brief?.output.durationSeconds).toBe(8);
  });

  it('routes Seedance identity references onto the multi-image field (#4652)', () => {
    const result = runVideoGenerationBrief({
      durationSeconds: 5,
      height: 1080,
      model: MODEL_KEYS.REPLICATE_BYTEDANCE_SEEDANCE_2_5,
      objective: 'The founder demos the product on the bench',
      references: [
        { assetId: 'start-frame', role: 'first_frame' },
        { assetId: 'character-front', role: 'character' },
        { assetId: 'hero-product', role: 'product' },
      ],
      surface: 'studio',
      width: 1920,
    });

    expect(result.dispatch).toMatchObject({
      reference_images: ['start-frame', 'character-front', 'hero-product'],
    });
    expect(result.dispatch).not.toHaveProperty('image');
    expect(result.evidence).toMatchObject({
      actionVerb: 'generate',
      status: 'compiled',
    });
    if (result.evidence.status === 'compiled') {
      expect(result.evidence.appliedFields).toEqual(
        expect.arrayContaining([
          'references.subject',
          'references.character',
          'references.product',
        ]),
      );
    }
  });

  it('sends plain image ids plus a video reference to Seedance 2.5 as references', () => {
    const result = runVideoGenerationBrief({
      height: 1920,
      model: MODEL_KEYS.REPLICATE_BYTEDANCE_SEEDANCE_2_5,
      objective: 'Two players rally under floodlights',
      referenceIds: ['player-a', 'player-b'],
      surface: 'studio',
      videoReferenceIds: ['rally-clip'],
      width: 1080,
    });

    expect(result.dispatch).toMatchObject({
      reference_images: ['player-a', 'player-b'],
      reference_videos: ['rally-clip'],
    });
    expect(result.dispatch).not.toHaveProperty('image');
    expect(result.evidence).toMatchObject({
      actionVerb: 'reference_video',
      status: 'compiled',
    });
  });
});
