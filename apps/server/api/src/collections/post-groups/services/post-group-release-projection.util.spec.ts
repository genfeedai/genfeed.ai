import { runWithActionOrigin } from '@api/action-origin/action-origin.context';
import { YoutubeAppOnlyException } from '@api/action-origin/youtube-app-only.policy';
import {
  IN_APP_CALLERS,
  OUTSIDE_CALLERS,
} from '@api/action-origin/youtube-app-only.testing';
import type { SchedulerPostTarget } from '@api/collections/post-groups/services/post-group.types';
import {
  assertTargetsAvailable,
  deriveReleaseTitle,
  readReleaseTransitions,
  toSyntheticReleaseGroup,
} from '@api/collections/post-groups/services/post-group-release-projection.util';

describe('deriveReleaseTitle', () => {
  it('flattens editor HTML content into a plain-text title', () => {
    expect(
      deriveReleaseTitle(
        null,
        '<p>AI content is taking over! <strong>Manual</strong> content&nbsp;&amp; more</p>',
      ),
    ).toBe('AI content is taking over! Manual content & more');
  });

  it('prefers the label and truncates long content', () => {
    expect(deriveReleaseTitle(' <b>Launch</b> ', '<p>Body</p>')).toBe('Launch');
    const title = deriveReleaseTitle(undefined, `<p>${'word '.repeat(40)}</p>`);
    expect(title.length).toBeLessThanOrEqual(80);
    expect(title.endsWith('...')).toBe(true);
  });

  it('falls back to Untitled post when nothing readable remains', () => {
    expect(deriveReleaseTitle('', '<p> </p>')).toBe('Untitled post');
  });
});

describe('toSyntheticReleaseGroup', () => {
  const slot = new Date('2026-12-05T13:00:00Z');
  const live = new Date('2026-12-04T15:01:52Z');

  function target(publishedAt: Date | null): SchedulerPostTarget {
    return {
      description: '<p>Body</p>',
      id: 'target-1',
      organizationId: 'org-1',
      publishedAt,
      scheduledDate: slot,
      userId: 'user-1',
    } as SchedulerPostTarget;
  }

  it('places a post published ahead of its slot at its publish time', () => {
    expect(toSyntheticReleaseGroup(target(live), 'org-1')?.scheduledAt).toEqual(
      live,
    );
  });

  it('keeps the slot for a post that has not published', () => {
    expect(toSyntheticReleaseGroup(target(null), 'org-1')?.scheduledAt).toEqual(
      slot,
    );
  });
});

describe('assertTargetsAvailable', () => {
  const targetsOn = (...platforms: string[]) =>
    platforms.map((platform) => ({ platform })) as SchedulerPostTarget[];

  it.each(OUTSIDE_CALLERS)(
    'refuses a release with a YouTube target for %s',
    (_name, caller) => {
      runWithActionOrigin(caller, () => {
        expect(() =>
          assertTargetsAvailable(targetsOn('instagram', 'youtube')),
        ).toThrow(YoutubeAppOnlyException);
        expect(() =>
          assertTargetsAvailable(targetsOn('instagram')),
        ).not.toThrow();
      });
    },
  );

  it.each(IN_APP_CALLERS)('lets every release through for %s', (_n, caller) => {
    expect(() =>
      runWithActionOrigin(caller, () =>
        assertTargetsAvailable(targetsOn('instagram', 'youtube')),
      ),
    ).not.toThrow();
  });
});

describe('readReleaseTransitions', () => {
  it('keeps the stored transitions and drops anything else', () => {
    const transition = { at: '2026-07-19T10:00:00.000Z', to: 'scheduled' };

    expect(
      readReleaseTransitions([transition, null, 'scheduled', { to: 'paused' }]),
    ).toEqual([transition]);
    expect(readReleaseTransitions(null)).toEqual([]);
  });
});
