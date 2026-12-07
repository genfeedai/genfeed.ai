import { PostGroupPolicyPreviewService } from '@api/collections/post-groups/services/post-group-policy-preview.service';
import type { IBrandPolicyViolation } from '@genfeedai/contracts/interfaces';
import { describe, expect, it, vi } from 'vitest';

const NOW = new Date('2026-12-07T09:00:00.000Z');

const REVIEW: IBrandPolicyViolation = {
  detail: 'Video is always reviewed by a member before it publishes.',
  rule: 'video_always_reviewed',
};
const HARD: IBrandPolicyViolation = {
  detail: 'Contains the banned phrase "guaranteed".',
  rule: 'banned_phrase',
};

function build(
  input: {
    credentials?: { brandId: string | null; id: string }[];
    ingredients?: { category: string; id: string }[];
    posts?: { id: string; platform: string }[];
    violations?: IBrandPolicyViolation[];
  } = {},
) {
  const prisma = {
    credential: {
      findMany: vi
        .fn()
        .mockResolvedValue(
          input.credentials ?? [{ brandId: 'brand-1', id: 'cred-1' }],
        ),
    },
    ingredient: {
      findMany: vi.fn().mockResolvedValue(input.ingredients ?? []),
    },
    post: { findMany: vi.fn().mockResolvedValue(input.posts ?? []) },
  };
  const hold = {
    previewViolationsForPost: vi.fn().mockResolvedValue(input.violations ?? []),
    previewViolationsForText: vi.fn().mockResolvedValue(input.violations ?? []),
  };
  return {
    hold,
    prisma,
    service: new PostGroupPolicyPreviewService(prisma as never, hold),
  };
}

const release = {
  baseContent: 'Launch day',
  scheduledDate: '2026-12-10T10:00:00.000Z',
  targets: [{ credentialId: 'cred-1', platform: 'linkedin' }],
  timezone: 'Europe/Paris',
  title: 'Launch',
};

describe('PostGroupPolicyPreviewService.previewReleases', () => {
  it('reports each rule with its release position and whether a yes in the conversation clears it', async () => {
    const { service } = build({ violations: [REVIEW, HARD] });

    await expect(
      service.previewReleases('org-1', [release, release], NOW),
    ).resolves.toEqual([
      {
        detail: REVIEW.detail,
        index: 0,
        isClearedByConfirmation: true,
        platform: 'linkedin',
        rule: 'video_always_reviewed',
      },
      {
        detail: HARD.detail,
        index: 0,
        isClearedByConfirmation: false,
        platform: 'linkedin',
        rule: 'banned_phrase',
      },
      expect.objectContaining({ index: 1, rule: 'video_always_reviewed' }),
      expect.objectContaining({ index: 1, rule: 'banned_phrase' }),
    ]);
  });

  it('judges the text a channel publishes, at its own time, for the brand of its account', async () => {
    const { hold, service } = build({
      credentials: [{ brandId: 'brand-9', id: 'cred-1' }],
    });

    await service.previewReleases(
      'org-1',
      [
        {
          ...release,
          targets: [
            {
              caption: 'Channel caption',
              credentialId: 'cred-1',
              platform: 'twitter',
              scheduledDate: '2026-12-11T08:00:00.000Z',
            },
          ],
        },
      ],
      NOW,
    );

    expect(hold.previewViolationsForText).toHaveBeenCalledWith({
      brandId: 'brand-9',
      format: 'text',
      organizationId: 'org-1',
      platform: 'twitter',
      publishAt: new Date('2026-12-11T08:00:00.000Z'),
      text: 'Channel caption',
    });
  });

  it('reads the release brand over its account brand, and the release text without a caption', async () => {
    const { hold, service } = build();

    await service.previewReleases(
      'org-1',
      [{ ...release, brandId: 'brand-2' }],
      NOW,
    );

    expect(hold.previewViolationsForText).toHaveBeenCalledWith(
      expect.objectContaining({
        brandId: 'brand-2',
        publishAt: new Date(release.scheduledDate),
        text: 'Launch day',
      }),
    );
  });

  it('treats a release with a video among its media as a video', async () => {
    const { hold, service } = build({
      ingredients: [
        { category: 'IMAGE', id: 'asset-1' },
        { category: 'VIDEO', id: 'asset-2' },
      ],
    });

    await service.previewReleases(
      'org-1',
      [
        {
          ...release,
          media: [{ assetId: 'asset-1' }, { assetId: 'asset-2' }],
        },
      ],
      NOW,
    );

    expect(hold.previewViolationsForText).toHaveBeenCalledWith(
      expect.objectContaining({ format: 'video' }),
    );
  });

  it('scopes the credential and media lookups to the organization', async () => {
    const { prisma, service } = build({
      ingredients: [{ category: 'IMAGE', id: 'asset-1' }],
    });

    await service.previewReleases(
      'org-1',
      [{ ...release, media: [{ assetId: 'asset-1' }] }],
      NOW,
    );

    expect(prisma.credential.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ organizationId: 'org-1' }),
      }),
    );
    expect(prisma.ingredient.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ organizationId: 'org-1' }),
      }),
    );
  });

  it('skips an undated draft, which publishes nothing', async () => {
    const { hold, service } = build({ violations: [REVIEW] });
    const { scheduledDate: _scheduledDate, ...draft } = release;

    await expect(
      service.previewReleases('org-1', [draft], NOW),
    ).resolves.toEqual([]);
    expect(hold.previewViolationsForText).not.toHaveBeenCalled();
  });

  it('skips a release whose brand cannot be told', async () => {
    const { hold, service } = build({ credentials: [] });

    await expect(
      service.previewReleases('org-1', [release], NOW),
    ).resolves.toEqual([]);
    expect(hold.previewViolationsForText).not.toHaveBeenCalled();
  });
});

describe('PostGroupPolicyPreviewService.previewRelease', () => {
  const posts = [
    { id: 'post-1', platform: 'linkedin' },
    { id: 'post-2', platform: 'twitter' },
  ];

  it('previews publish-now as a post going out now, one entry per channel', async () => {
    const { hold, service } = build({ posts, violations: [REVIEW] });

    const holds = await service.previewRelease(
      'org-1',
      'release-1',
      'publish-now',
      undefined,
      NOW,
    );

    expect(hold.previewViolationsForPost.mock.calls).toEqual([
      ['org-1', 'post-1', NOW],
      ['org-1', 'post-2', NOW],
    ]);
    expect(holds.map((entry) => entry.platform)).toEqual([
      'linkedin',
      'twitter',
    ]);
    expect(holds[0]).not.toHaveProperty('index');
  });

  it('previews a dated reopen at the date it would be scheduled for', async () => {
    const { hold, service } = build({ posts });

    await service.previewRelease(
      'org-1',
      'release-1',
      'reopen',
      '2026-12-20T10:00:00.000Z',
      NOW,
    );

    expect(hold.previewViolationsForPost).toHaveBeenCalledWith(
      'org-1',
      'post-1',
      new Date('2026-12-20T10:00:00.000Z'),
    );
  });

  it('keeps a resumed post at its own time', async () => {
    const { hold, service } = build({ posts });

    await service.previewRelease(
      'org-1',
      'release-1',
      'resume',
      undefined,
      NOW,
    );

    expect(hold.previewViolationsForPost).toHaveBeenCalledWith(
      'org-1',
      'post-1',
      undefined,
    );
  });

  it('looks only at this organization’s unsent channel posts of the release', async () => {
    const { prisma, service } = build({ posts });

    await service.previewRelease('org-1', 'release-1', 'resume');

    const [query] = prisma.post.findMany.mock.calls[0] ?? [];
    const where = (query as { where: Record<string, unknown> }).where;
    expect(where).toMatchObject({
      OR: [{ groupId: 'release-1' }, { id: 'release-1' }],
      organizationId: 'org-1',
      parentId: null,
      targetExecutionState: { notIn: ['publishing', 'published'] },
    });
  });
});
