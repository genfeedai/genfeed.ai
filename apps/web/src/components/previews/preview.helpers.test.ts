import {
  CredentialPlatform,
  ReleaseAttachmentKind,
} from '@genfeedai/contracts';
import { getCaptionPreviewState } from '@ui/posts/platform-preview/PlatformPreview.data';
import { describe, expect, it } from 'vitest';

import {
  buildTargetPreview,
  getAuthorHandle,
  getAuthorName,
  resolveFirstComment,
  resolveSignature,
  resolveTargetCaption,
} from './preview.helpers';
import {
  makeAttachment,
  makeCredential,
  makeRelease,
  makeTarget,
} from './preview.test-helpers';

describe('resolveTargetCaption', () => {
  it('shows stored HTML content as plain text, not markup', () => {
    const release = makeRelease({
      baseContent: '<p>Tom &amp; Jerry</p><p>Second line</p>',
    });
    const target = makeTarget({ settings: {} });

    expect(resolveTargetCaption(release, target)).toBe(
      'Tom & Jerry\n\nSecond line',
    );
  });

  it('falls back to the release base content with no target override', () => {
    const release = makeRelease({ baseContent: 'Shared caption' });
    const target = makeTarget({ settings: {} });

    expect(resolveTargetCaption(release, target)).toBe('Shared caption');
  });

  it('prefers a non-empty per-target caption override', () => {
    const release = makeRelease({ baseContent: 'Shared caption' });
    const target = makeTarget({
      settings: { caption: 'Instagram-only caption' },
    });

    expect(resolveTargetCaption(release, target)).toBe(
      'Instagram-only caption',
    );
  });

  it('ignores a blank override and falls back to the release caption', () => {
    const release = makeRelease({ baseContent: 'Shared caption' });
    const target = makeTarget({ settings: { caption: '   ' } });

    expect(resolveTargetCaption(release, target)).toBe('Shared caption');
  });
});

describe('getCaptionPreviewState', () => {
  it('does not truncate captions within the platform limit', () => {
    const state = getCaptionPreviewState('short caption', 'linkedin', 280);

    expect(state.isOverLimit).toBe(false);
    expect(state.previewText).toBe('short caption');
    expect(state.count).toBe(13);
  });

  it('truncates at the platform limit and appends an ellipsis', () => {
    const caption = 'x'.repeat(300);
    const state = getCaptionPreviewState(caption, 'linkedin', 280);

    expect(state.isOverLimit).toBe(true);
    expect(state.maxLength).toBe(280);
    expect(state.previewText).toBe(`${'x'.repeat(280)}...`);
  });

  it('counts and truncates X captions by weight, so a link is 23 and CJK is 2', () => {
    const link = getCaptionPreviewState(
      `Read https://example.com/${'a'.repeat(400)}`,
      'twitter',
      280,
    );
    const cjk = getCaptionPreviewState('日'.repeat(10), 'twitter', 8);

    expect(link.count).toBe(28);
    expect(link.isOverLimit).toBe(false);
    expect(cjk.count).toBe(20);
    expect(cjk.previewText).toBe(`${'日'.repeat(4)}...`);
  });

  it('is unicode-safe when counting and truncating', () => {
    const caption = '🎉'.repeat(10);
    const state = getCaptionPreviewState(caption, 'linkedin', 5);

    expect(state.count).toBe(10);
    expect(state.previewText).toBe(`${'🎉'.repeat(5)}...`);
  });
});

describe('resolveSignature', () => {
  it('returns undefined when no signature attachment applies', () => {
    const release = makeRelease();
    const target = makeTarget();

    expect(resolveSignature(release, target)).toBeUndefined();
  });

  it('joins release-wide and target-scoped signatures exactly once, in order', () => {
    const target = makeTarget({ id: 'target-1' });
    const release = makeRelease({
      attachments: [
        makeAttachment({
          body: 'Global signature',
          kind: ReleaseAttachmentKind.SIGNATURE,
          order: 0,
          targetId: null,
        }),
      ],
    });
    target.attachments = [
      makeAttachment({
        body: 'Target signature',
        kind: ReleaseAttachmentKind.SIGNATURE,
        order: 1,
        targetId: 'target-1',
      }),
    ];

    const signature = resolveSignature(release, target);

    expect(signature).toBe('Global signature\nTarget signature');
    expect(signature?.match(/Global signature/g)).toHaveLength(1);
    expect(signature?.match(/Target signature/g)).toHaveLength(1);
  });

  it('excludes a signature scoped to a different target', () => {
    const target = makeTarget({ id: 'target-1' });
    target.attachments = [
      makeAttachment({
        body: 'Other target signature',
        kind: ReleaseAttachmentKind.SIGNATURE,
        targetId: 'target-2',
      }),
    ];
    const release = makeRelease();

    expect(resolveSignature(release, target)).toBeUndefined();
  });

  it('excludes a signature scoped to a different platform', () => {
    const target = makeTarget({ platform: CredentialPlatform.INSTAGRAM });
    const release = makeRelease({
      attachments: [
        makeAttachment({
          body: 'X-only signature',
          kind: ReleaseAttachmentKind.SIGNATURE,
          platform: CredentialPlatform.TWITTER,
        }),
      ],
    });

    expect(resolveSignature(release, target)).toBeUndefined();
  });
});

describe('resolveFirstComment', () => {
  it('surfaces only the lowest-order matching comment attachment', () => {
    const target = makeTarget();
    target.attachments = [
      makeAttachment({
        body: 'Second comment',
        kind: ReleaseAttachmentKind.COMMENT,
        order: 1,
      }),
      makeAttachment({
        body: 'First comment',
        kind: ReleaseAttachmentKind.COMMENT,
        order: 0,
      }),
    ];
    const release = makeRelease();

    expect(resolveFirstComment(release, target)).toBe('First comment');
  });

  it('returns undefined when no comment attachment applies', () => {
    const release = makeRelease();
    const target = makeTarget();

    expect(resolveFirstComment(release, target)).toBeUndefined();
  });
});

describe('author resolution', () => {
  it.each([
    { expected: 'Real Name', overrides: { externalName: 'Real Name' } },
    {
      expected: 'Fallback Label',
      overrides: { externalName: undefined, label: 'Fallback Label' },
    },
    {
      expected: 'genfeed',
      overrides: {
        externalHandle: '@genfeed',
        externalName: undefined,
        label: undefined,
      },
    },
    {
      expected: 'Your Account',
      overrides: {
        externalHandle: undefined,
        externalName: undefined,
        label: undefined,
      },
    },
  ])('names the author $expected', ({ expected, overrides }) => {
    expect(getAuthorName(makeCredential(overrides))).toBe(expected);
  });

  it('normalizes the handle to always be @-prefixed', () => {
    expect(getAuthorHandle(makeCredential({ externalHandle: 'genfeed' }))).toBe(
      '@genfeed',
    );
    expect(
      getAuthorHandle(makeCredential({ externalHandle: '@genfeed' })),
    ).toBe('@genfeed');
    expect(getAuthorHandle(makeCredential({ externalHandle: undefined }))).toBe(
      '@youraccount',
    );
  });
});

describe('buildTargetPreview thread', () => {
  const linkPreviews = {
    'https://example.com/a': { title: 'A', url: 'https://example.com/a' },
    'https://example.com/b': { title: 'B', url: 'https://example.com/b' },
  };

  it('puts the replies after the post, each with its own link card', () => {
    const preview = buildTargetPreview({
      credential: makeCredential(),
      linkPreviews,
      release: makeRelease({ baseContent: 'First https://example.com/a' }),
      replies: [
        { caption: 'Second https://example.com/b.', id: 'reply-1', media: [] },
      ],
      target: makeTarget(),
    });

    expect(preview.linkPreview?.title).toBe('A');
    expect(preview.threadSegments).toMatchObject([
      { caption: 'First https://example.com/a' },
      {
        caption: 'Second https://example.com/b.',
        id: 'reply-1',
        linkPreview: { title: 'B' },
      },
    ]);
  });

  it('is not a thread without replies', () => {
    const preview = buildTargetPreview({
      credential: makeCredential(),
      linkPreviews,
      release: makeRelease({ baseContent: 'No link here' }),
      target: makeTarget(),
    });

    expect(preview.threadSegments).toBeUndefined();
    expect(preview.linkPreview).toBeUndefined();
  });
});

describe('buildTargetPreview media', () => {
  it('carries the stored pixel size so the preview can size media before it loads', () => {
    const preview = buildTargetPreview({
      credential: makeCredential(),
      release: makeRelease({
        media: [
          {
            assetId: 'reel',
            height: 1920,
            kind: 'short_video',
            url: 'https://cdn.example.com/reel.mp4',
            width: 1080,
          },
        ],
      }),
      target: makeTarget(),
    });

    expect(preview.media).toMatchObject([
      { height: 1920, id: 'reel', kind: 'short_video', width: 1080 },
    ]);
  });
});
