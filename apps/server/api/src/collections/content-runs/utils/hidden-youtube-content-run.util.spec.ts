import { runWithActionOrigin } from '@api/action-origin/action-origin.context';
import {
  IN_APP_CALLERS,
  OUTSIDE_CALLERS,
} from '@api/action-origin/youtube-app-only.testing';
import { withoutHiddenYoutubeResults } from '@api/collections/content-runs/utils/hidden-youtube-content-run.util';
import { describe, expect, it } from 'vitest';

const results = {
  analyticsSummary: { summary: 'Reach is up', totalViews: 900 },
  recommendations: [{ title: 'Post again' }],
};
const mixedRun = {
  ...results,
  id: 'run-1',
  variants: [{ platform: 'tiktok' }, { platform: 'youtube' }],
};
const tiktokRun = {
  ...results,
  id: 'run-2',
  variants: [{ platform: 'tiktok' }],
};

describe('withoutHiddenYoutubeResults', () => {
  it.each(OUTSIDE_CALLERS)(
    'withholds results that include YouTube from %s',
    (_caller, origin) => {
      const visible = runWithActionOrigin(origin, () =>
        withoutHiddenYoutubeResults(mixedRun),
      );
      expect(visible).toEqual({
        id: 'run-1',
        variants: [{ platform: 'tiktok' }],
      });
    },
  );

  it('withholds results whose text names YouTube', () => {
    const run = {
      ...tiktokRun,
      analyticsSummary: { topPlatform: 'YOUTUBE' },
    };
    expect(
      runWithActionOrigin(OUTSIDE_CALLERS[0][1], () =>
        withoutHiddenYoutubeResults(run),
      ),
    ).not.toHaveProperty('analyticsSummary');
  });

  it('returns results of the other channels to an outside caller', () => {
    expect(
      runWithActionOrigin(OUTSIDE_CALLERS[0][1], () =>
        withoutHiddenYoutubeResults(tiktokRun),
      ),
    ).toEqual(tiktokRun);
  });

  it.each(IN_APP_CALLERS)('returns every result to %s', (_caller, origin) => {
    expect(
      runWithActionOrigin(origin, () => withoutHiddenYoutubeResults(mixedRun)),
    ).toEqual(mixedRun);
  });
});
