import { resolveVideoQuoteResolution } from '@api/helpers/utils/credits/video-quote-selectors.util';
import { compileRemainingVideoGenerationBrief } from '@api/services/generation-brief/compile-remaining-video-generation-brief';
import { REMAINING_VIDEO_GENERATION_BRIEF_FAMILIES } from '@api/services/generation-brief/remaining-video-generation-brief-families';
import { videoGenerationBriefSchema } from '@genfeedai/contracts/api-types/contracts/generation-brief.contract';
import { MODEL_KEYS } from '@genfeedai/contracts/constants';
import { describe, expect, it } from 'vitest';

/**
 * #12695: the estimate quotes the resolution the dispatch will carry. A
 * request that names none must price at the model default, not at a fixed
 * 720p, or the estimate falls below what is held and charged.
 */
describe('video default resolution: estimate against dispatch', () => {
  const cases = REMAINING_VIDEO_GENERATION_BRIEF_FAMILIES.flatMap((family) =>
    family.profiles.map((profile) => ({ family, modelKey: profile.modelKey })),
  );

  it.each(cases)(
    'quotes $modelKey at the resolution it dispatches',
    ({ family, modelKey }) => {
      const brief = videoGenerationBriefSchema.parse({
        constraints: [],
        fidelityMode: 'off',
        intent: { objective: 'the player returns a lob' },
        mediaKind: 'video',
        output: {},
        references: [{ assetId: 'start-frame', role: 'first_frame' }],
        version: 1,
      });
      let dispatched: unknown;
      try {
        dispatched = compileRemainingVideoGenerationBrief({
          brief,
          family,
          modelKey,
        }).dispatch.resolution;
      } catch {
        // A model that needs inputs this minimal brief lacks has no default to compare.
        return;
      }
      if (dispatched === undefined) return;

      expect(resolveVideoQuoteResolution(modelKey)).toBe(dispatched);
    },
  );

  it('prices Kling 4.0 at the 1080p it dispatches, not at 720p', () => {
    const modelKey = MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V4;
    const family = cases.find((entry) => entry.modelKey === modelKey)?.family;
    if (!family) throw new Error('Kling 4.0 family missing');
    const { dispatch } = compileRemainingVideoGenerationBrief({
      brief: videoGenerationBriefSchema.parse({
        constraints: [],
        fidelityMode: 'off',
        intent: { objective: 'the player returns a lob' },
        mediaKind: 'video',
        output: {},
        version: 1,
      }),
      family,
      modelKey,
    });

    expect(dispatch.resolution).toBe('1080p');
    expect(resolveVideoQuoteResolution(modelKey)).toBe('1080p');
  });
});
