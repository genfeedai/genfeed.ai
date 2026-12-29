import { runWithActionOrigin } from '@api/action-origin/action-origin.context';
import {
  assertPlatformAvailable,
  assertYoutubeAvailable,
  hiddenYoutubeNullableWhere,
  hiddenYoutubePostFilters,
  hiddenYoutubePostRowSql,
  hiddenYoutubeSql,
  hiddenYoutubeWhere,
  isYoutubeHiddenFrom,
  isYoutubeHiddenFromWebhooks,
  knownOffYoutubeDataFilters,
  withoutHiddenYoutube,
  YoutubeAppOnlyException,
} from '@api/action-origin/youtube-app-only.policy';
import {
  IN_APP_CALLERS,
  OUTSIDE_CALLERS,
} from '@api/action-origin/youtube-app-only.testing';
import { rowsMatchingPlatformWhere } from '@api/action-origin/youtube-rows.testing';
import {
  assertYoutubeMemberApproval,
  assertYoutubeUploadStillApproved,
} from '@api/publish-approvals/youtube-member-approval';
import {
  ActionOrigin,
  YOUTUBE_APP_ONLY_ERROR_CODE,
  YOUTUBE_APP_ONLY_MESSAGE,
} from '@genfeedai/contracts';
import { describe, expect, it } from 'vitest';

const ROWS = [
  { id: 'yt', platform: 'youtube' },
  { id: 'x', platform: 'twitter' },
  { id: 'none', platform: null },
];
const ids = (rows: ReadonlyArray<{ id: string }>) => rows.map(({ id }) => id);

describe('YouTube is available only in the Genfeed app', () => {
  describe.each(OUTSIDE_CALLERS)('%s', (_name, caller) => {
    const asCaller = <T>(run: () => T): T => runWithActionOrigin(caller, run);

    it('is refused with a 403 that points to the app', () => {
      let refusal: unknown;
      try {
        asCaller(() => assertYoutubeAvailable());
      } catch (error) {
        refusal = error;
      }
      expect(refusal).toBeInstanceOf(YoutubeAppOnlyException);
      const exception = refusal as YoutubeAppOnlyException;
      expect(exception.getStatus()).toBe(403);
      expect(exception.getResponse()).toMatchObject({
        code: YOUTUBE_APP_ONLY_ERROR_CODE,
        detail: YOUTUBE_APP_ONLY_MESSAGE,
      });
    });

    it.each(['youtube', 'YOUTUBE', 'YouTube'])('is refused %s', (platform) => {
      expect(() => asCaller(() => assertPlatformAvailable(platform))).toThrow(
        YoutubeAppOnlyException,
      );
    });

    it.each(['twitter', 'google_ads', null, undefined])(
      'still reaches %s',
      (platform) => {
        expect(() =>
          asCaller(() => assertPlatformAvailable(platform)),
        ).not.toThrow();
      },
    );

    it('gets mixed results without YouTube', () => {
      asCaller(() => {
        expect(
          ids(withoutHiddenYoutube(ROWS, ({ platform }) => platform)),
        ).toEqual(['x', 'none']);
        expect(
          ids(rowsMatchingPlatformWhere(ROWS, hiddenYoutubeWhere('youtube'))),
        ).toEqual(['x']);
        expect(
          ids(
            rowsMatchingPlatformWhere(
              ROWS,
              hiddenYoutubeNullableWhere('youtube'),
            ),
          ),
        ).toEqual(['x', 'none']);
        expect(hiddenYoutubeSql('p.platform').sql).toContain("<> 'youtube'");
      });
    });

    it('judges a post without a platform by its channel', () => {
      asCaller(() => {
        const { sql } = hiddenYoutubePostRowSql('p');
        expect(sql).toContain("<> 'youtube'");
        expect(sql).toContain('youtube_channel."id" = p."credentialId"');
        expect(hiddenYoutubePostFilters()).toHaveLength(2);
      });
    });

    it('gets no pattern whose posts named no platform', () => {
      asCaller(() => {
        expect(knownOffYoutubeDataFilters()).toContainEqual({
          NOT: [{ data: { equals: 'all', path: ['platform'] } }],
        });
      });
    });

    it.each(['upload', 'edit', 'reply'] as const)(
      'cannot %s with an approval',
      (action) => {
        expect(() =>
          assertYoutubeMemberApproval(action, {
            ...caller,
            isMemberConfirmedInThread: true,
            youtubeApprovalId: 'approval-1',
          }),
        ).toThrow(YoutubeAppOnlyException);
      },
    );

    it('cannot run a YouTube upload it already had approved', () => {
      const provenance = {
        ...caller,
        isMemberConfirmedInThread: true,
        youtubeApprovalId: 'approval-1',
      };
      expect(() =>
        assertYoutubeUploadStillApproved('youtube', provenance),
      ).toThrow(YoutubeAppOnlyException);
      expect(() =>
        assertYoutubeUploadStillApproved('twitter', provenance),
      ).not.toThrow();
    });
  });

  describe.each([
    ...IN_APP_CALLERS,
    ['background work', { origin: ActionOrigin.UNKNOWN }] as const,
  ])('%s', (_name, caller) => {
    it('still works with YouTube', () => {
      runWithActionOrigin(caller, () => {
        expect(isYoutubeHiddenFrom()).toBe(false);
        expect(() => assertPlatformAvailable('youtube')).not.toThrow();
        expect(withoutHiddenYoutube(ROWS, (row) => row.platform)).toEqual(ROWS);
        expect(hiddenYoutubeWhere('youtube')).toEqual({});
        expect(hiddenYoutubeNullableWhere('youtube')).toEqual({});
        expect(hiddenYoutubeSql('p.platform').sql).toBe('');
      });
    });
  });

  it('applies to outbound webhooks whoever triggered the event', () => {
    for (const [, caller] of IN_APP_CALLERS) {
      expect(
        runWithActionOrigin(caller, () => isYoutubeHiddenFromWebhooks()),
      ).toBe(true);
    }
  });
});
