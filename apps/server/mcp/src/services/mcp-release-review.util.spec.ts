import type {
  IReleasePolicyHold,
  IScheduledReleaseBatchPost,
} from '@genfeedai/contracts/interfaces';
import {
  isReleaseReviewCurrent,
  releaseReviewPolicy,
  snapshotReleaseReview,
  takeReleaseReviewDigests,
} from '@mcp/services/mcp-release-review.util';
import { describe, expect, it, vi } from 'vitest';

type Release = {
  baseContent: string;
  scheduledDate?: string;
  targets: { credentialId: string; platform: string }[];
  timezone?: string;
  title: string;
};

const VIDEO_HOLD: IReleasePolicyHold = {
  detail: 'Video is always reviewed by a member before it publishes.',
  index: 0,
  isClearedByConfirmation: true,
  platform: 'linkedin',
  rule: 'video_always_reviewed',
};

/** The scheduler's preview of each channel: one post per release it is sent. */
function previewOf(
  releases: readonly unknown[],
  mediaUrl = 'https://cdn.genfeed.ai/signed?sig=1',
): IScheduledReleaseBatchPost[] {
  return releases.map((value, index) => {
    const release = value as Release;
    return {
      accountHandle: 'genfeed',
      accountLabel: 'Genfeed',
      error: null,
      index,
      isRemoved: false,
      media: [{ kind: 'video', order: 0, url: mediaUrl }],
      platform: release.targets[0]?.platform ?? 'linkedin',
      releaseId: null,
      scheduledAt: release.scheduledDate ?? null,
      text: release.baseContent,
      timezone: release.timezone ?? null,
      title: release.title,
    } as IScheduledReleaseBatchPost;
  });
}

function build(holds: IReleasePolicyHold[] = []) {
  const warnings: unknown[][] = [];
  const previewScheduledReleaseBatch = vi.fn(async (releases: unknown[]) =>
    previewOf(releases),
  );
  const previewReleasePolicyHolds = vi.fn(async () => holds);
  return {
    client: {
      scheduler: { previewReleasePolicyHolds, previewScheduledReleaseBatch },
    } as never,
    logger: { warn: (...args: unknown[]) => warnings.push(args) },
    previewReleasePolicyHolds,
    previewScheduledReleaseBatch,
    warnings,
  };
}

const release: Release = {
  baseContent: 'Launch day',
  scheduledDate: '2026-12-24T08:00:00.000Z',
  targets: [{ credentialId: 'credential-1', platform: 'linkedin' }],
  timezone: 'Europe/Paris',
  title: 'Launch',
};

describe('snapshotReleaseReview', () => {
  it('previews every channel and fingerprints each release once', async () => {
    const { client, logger, previewScheduledReleaseBatch } = build([
      VIDEO_HOLD,
    ]);
    const twoChannels = {
      ...release,
      targets: [
        { credentialId: 'credential-1', platform: 'linkedin' },
        { credentialId: 'credential-2', platform: 'instagram' },
      ],
    };

    const snapshot = await snapshotReleaseReview(
      client,
      { releases: [twoChannels, { ...release, title: 'Follow-up' }] },
      logger,
    );

    expect(previewScheduledReleaseBatch).toHaveBeenCalledWith([
      { ...twoChannels, targets: [twoChannels.targets[0]] },
      { ...twoChannels, targets: [twoChannels.targets[1]] },
      { ...release, title: 'Follow-up' },
    ]);
    expect(snapshot.posts?.map((post) => post.releaseIndex)).toEqual([0, 0, 1]);
    expect(snapshot.posts?.map((post) => post.platform)).toEqual([
      'linkedin',
      'instagram',
      'linkedin',
    ]);
    expect(snapshot.holds).toEqual([VIDEO_HOLD]);
    expect(snapshot.digests).toHaveLength(2);
    expect(
      snapshot.digests?.every((value) => /^[a-f0-9]{64}$/.test(value)),
    ).toBe(true);
  });

  it('keeps the same fingerprint when only the signed media URL changes', async () => {
    const { client, logger, previewScheduledReleaseBatch } = build();
    const first = await snapshotReleaseReview(client, { release }, logger);
    previewScheduledReleaseBatch.mockImplementation(async (releases) =>
      previewOf(releases, 'https://cdn.genfeed.ai/signed?sig=2'),
    );

    const second = await snapshotReleaseReview(client, { release }, logger);

    expect(second.digests).toEqual(first.digests);
  });

  it.each([
    ['the caption', { release: { ...release, baseContent: 'Launch night' } }],
    [
      'the time',
      { release: { ...release, scheduledDate: '2026-12-25T08:00:00.000Z' } },
    ],
    [
      'the account',
      {
        release: {
          ...release,
          targets: [{ credentialId: 'credential-9', platform: 'linkedin' }],
        },
      },
    ],
  ])('changes the fingerprint when %s changes', async (_label, changed) => {
    const { client, logger } = build();
    const reviewed = await snapshotReleaseReview(client, { release }, logger);

    const now = await snapshotReleaseReview(client, changed, logger);

    expect(isReleaseReviewCurrent(now, reviewed.digests ?? [])).toBe(false);
  });

  it('changes the fingerprint when a Policy hold appears', async () => {
    const { client, logger, previewReleasePolicyHolds } = build();
    const reviewed = await snapshotReleaseReview(client, { release }, logger);
    previewReleasePolicyHolds.mockResolvedValue([VIDEO_HOLD]);

    const now = await snapshotReleaseReview(client, { release }, logger);

    expect(isReleaseReviewCurrent(now, reviewed.digests ?? [])).toBe(false);
  });

  it('fingerprints a release the same alone as inside the batch it was reviewed in', async () => {
    const { client, logger, previewReleasePolicyHolds } = build();
    // The Policy names a hold by its release's position in the call it checks.
    previewReleasePolicyHolds.mockImplementation((async (input: {
      releases: Release[];
    }) =>
      input.releases.flatMap((item, index) =>
        item.title === 'Launch' ? [{ ...VIDEO_HOLD, index }] : [],
      )) as never);
    const other = { ...release, title: 'Other' };
    const batch = await snapshotReleaseReview(
      client,
      { releases: [other, release] },
      logger,
    );

    const alone = await snapshotReleaseReview(client, { release }, logger);

    expect(alone.digests).toEqual([batch.digests?.[1]]);
  });

  it('cannot be approved when the posts could not be previewed', async () => {
    const { client, logger, previewScheduledReleaseBatch, warnings } = build();
    const failure = new Error('API unreachable');
    previewScheduledReleaseBatch.mockRejectedValue(failure);

    const snapshot = await snapshotReleaseReview(client, { release }, logger);

    expect(snapshot).toMatchObject({ digests: null, posts: null });
    expect(warnings).toEqual([
      ['Could not preview the releases for review', failure],
    ]);
  });

  it('survives a preview that throws before it returns', async () => {
    const { logger } = build();
    const client = {
      scheduler: {
        previewReleasePolicyHolds: () => {
          throw new Error('not wired');
        },
        previewScheduledReleaseBatch: () => {
          throw new Error('not wired');
        },
      },
    } as never;

    await expect(
      snapshotReleaseReview(client, { release }, logger),
    ).resolves.toMatchObject({ digests: null, holds: null, posts: null });
  });

  it('does not preview more channels than one preview covers', async () => {
    const { client, logger, previewScheduledReleaseBatch } = build();
    const releases = Array.from({ length: 60 }, (_, index) => ({
      ...release,
      title: `Post ${index}`,
    }));

    const snapshot = await snapshotReleaseReview(client, { releases }, logger);

    expect(previewScheduledReleaseBatch).not.toHaveBeenCalled();
    expect(snapshot).toMatchObject({
      digests: null,
      isTooLarge: true,
      posts: null,
    });
  });

  it('names the Policy as unavailable when the holds could not be read', async () => {
    const { client, logger, previewReleasePolicyHolds } = build();
    previewReleasePolicyHolds.mockRejectedValue(new Error('down'));

    const snapshot = await snapshotReleaseReview(client, { release }, logger);

    expect(releaseReviewPolicy(snapshot)).toEqual({ kind: 'unavailable' });
  });
});

describe('isReleaseReviewCurrent', () => {
  const snapshot = {
    digests: ['a'.repeat(64), 'b'.repeat(64)],
    holds: [],
    isTooLarge: false,
    posts: [],
    releases: [{}, {}],
  };

  it('holds only for the same fingerprints, in the same order', () => {
    expect(
      isReleaseReviewCurrent(snapshot, ['a'.repeat(64), 'b'.repeat(64)]),
    ).toBe(true);
    expect(
      isReleaseReviewCurrent(snapshot, ['b'.repeat(64), 'a'.repeat(64)]),
    ).toBe(false);
    expect(isReleaseReviewCurrent(snapshot, ['a'.repeat(64)])).toBe(false);
    expect(isReleaseReviewCurrent({ ...snapshot, digests: null }, [])).toBe(
      false,
    );
  });
});

describe('takeReleaseReviewDigests', () => {
  it('takes the fingerprints off a release call', () => {
    expect(
      takeReleaseReviewDigests('create_scheduled_release', {
        release,
        reviewDigests: ['a'],
      }),
    ).toEqual({ args: { release }, digests: ['a'] });
  });

  it('turns a malformed value into fingerprints that never match', () => {
    expect(
      takeReleaseReviewDigests('create_scheduled_release', {
        release,
        reviewDigests: 'a',
      }),
    ).toEqual({ args: { release }, digests: [] });
  });

  it('leaves a call without them, and any other tool, untouched', () => {
    const args = { release };
    expect(takeReleaseReviewDigests('create_scheduled_release', args)).toEqual({
      args,
      digests: null,
    });
    const other = { reviewDigests: ['a'] };
    expect(takeReleaseReviewDigests('create_post', other)).toEqual({
      args: other,
      digests: null,
    });
  });
});
