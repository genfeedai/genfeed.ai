import { runWithActionOrigin } from '@api/action-origin/action-origin.context';
import {
  IN_APP_CALLERS,
  OUTSIDE_CALLERS,
} from '@api/action-origin/youtube-app-only.testing';
import {
  assertContentRunAvailable,
  visibleContentRunWhere,
} from '@api/collections/content-runs/utils/youtube-content-run.util';
import { YOUTUBE_APP_ONLY_ERROR_CODE } from '@genfeedai/contracts';
import { describe, expect, it } from 'vitest';

const YOUTUBE_RUNS: ReadonlyArray<readonly [string, unknown]> = [
  ['a remixed source', { sourceSnapshot: { platform: 'youtube' } }],
  ['a brief', { input: { platform: 'YouTube' } }],
  ['a publish target', { publish: { platform: 'YOUTUBE' } }],
  [
    'a remix target',
    {
      draft: { target: { kind: 'organic', platform: 'youtube' } },
      sourceSnapshot: { platform: 'tiktok' },
    },
  ],
];

describe('content runs on YouTube', () => {
  describe.each(OUTSIDE_CALLERS)('for %s', (_caller, origin) => {
    it.each(YOUTUBE_RUNS)('refuses a run with %s', (_label, config) => {
      let refusal: unknown;
      try {
        runWithActionOrigin(origin, () => assertContentRunAvailable(config));
      } catch (error: unknown) {
        refusal = error;
      }
      expect(refusal).toMatchObject({
        response: { code: YOUTUBE_APP_ONLY_ERROR_CODE },
        status: 403,
      });
    });

    it.each([
      ['another platform', { sourceSnapshot: { platform: 'tiktok' } }],
      ['no platform', { brief: { angle: 'A YouTube-style hook' } }],
      ['no stored config', null],
    ])('allows a run with %s', (_label, config) => {
      expect(() =>
        runWithActionOrigin(origin, () => assertContentRunAvailable(config)),
      ).not.toThrow();
    });
  });

  describe.each(IN_APP_CALLERS)('for %s', (_caller, origin) => {
    it.each(YOUTUBE_RUNS)('allows a run with %s', (_label, config) => {
      expect(() =>
        runWithActionOrigin(origin, () => assertContentRunAvailable(config)),
      ).not.toThrow();
    });

    it('leaves the run query as it is', () => {
      const where = { brandId: 'brand-1' };
      expect(
        runWithActionOrigin(origin, () => visibleContentRunWhere(where)),
      ).toEqual(where);
    });
  });
});
