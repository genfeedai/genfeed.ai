import {
  CredentialPlatform,
  TargetValidationState,
} from '@genfeedai/contracts';
import type { IPost } from '@genfeedai/contracts/interfaces';
import {
  buildPostTargets,
  resolvePlatformPreviewTarget,
  UNASSIGNED_PREVIEW_PLATFORM,
} from '@ui/posts/platform-preview/PlatformPreview.data';
import { describe, expect, it } from 'vitest';

describe('buildPostTargets', () => {
  it('turns stored HTML descriptions into plain captions for every segment', () => {
    const post = {
      children: [{ description: '<p>Reply &amp; more</p>', id: 'child-1' }],
      description: '<p>First</p><p>Second</p>',
      id: 'post-1',
      platform: CredentialPlatform.TWITTER,
    } as unknown as IPost;

    const [target] = buildPostTargets(post);

    expect(target?.caption).toBe('First\n\nSecond');
    expect(target?.threadSegments?.map((segment) => segment.caption)).toEqual([
      'First\n\nSecond',
      'Reply & more',
    ]);
  });

  it('invents no handle or name beside a connected account without one', () => {
    const post = {
      credential: { externalName: 'Acme Page' },
      description: 'Hello',
      id: 'post-3',
      platform: CredentialPlatform.FACEBOOK,
    } as unknown as IPost;

    expect(buildPostTargets(post)[0]?.author).toEqual({ name: 'Acme Page' });
  });

  it('previews a post with no channel once, not on every platform', () => {
    const post = {
      description: 'A draft not yet assigned to a channel',
      id: 'post-2',
      label: 'Short 07',
      platform: null,
    } as unknown as IPost;

    const targets = buildPostTargets(post);

    expect(targets).toHaveLength(1);
    expect(targets[0]?.platform).toBe(UNASSIGNED_PREVIEW_PLATFORM);
  });
});

it('explains why the image-only Reel cannot be scheduled in the preview', () => {
  const { validation } = resolvePlatformPreviewTarget({
    author: { handle: 'brand', name: 'Brand' },
    caption: 'An image',
    media: [
      { id: 'photo', kind: 'image', url: 'https://cdn.example.com/photo.jpg' },
    ],
    platform: CredentialPlatform.INSTAGRAM,
    publishMode: 'scheduled',
    settings: { placement: 'reel' },
  });
  expect(validation).toMatchObject({
    valid: false,
    errors: [{ message: expect.stringContaining('Add a video') }],
  });
});

describe('a TikTok preview and the levels its account allows', () => {
  const validate = (
    tiktokPrivacyOptions: string[] | null | undefined,
    isThread = false,
  ) =>
    resolvePlatformPreviewTarget({
      author: { handle: 'brand', name: 'Brand' },
      caption: 'A video',
      media: [
        { id: 'clip', kind: 'video', url: 'https://cdn.example.com/clip.mp4' },
      ],
      platform: CredentialPlatform.TIKTOK,
      settings: { musicUsageAccepted: true, privacyLevel: 'public' },
      threadSegments: isThread
        ? [
            { caption: 'A video', id: 'one' },
            { caption: 'A reply', id: 'two' },
          ]
        : undefined,
      tiktokPrivacyOptions,
    }).validation.validationState;

  it.each([false, true])(
    'blocks a refused level and warns when they are unknown (thread: %s)',
    (isThread) => {
      expect(validate(['SELF_ONLY'], isThread)).toBe(
        TargetValidationState.INVALID,
      );
      expect(validate(null, isThread)).toBe(TargetValidationState.WARNING);
      expect(validate(['PUBLIC_TO_EVERYONE'], isThread)).toBe(
        TargetValidationState.VALID,
      );
    },
  );
});

describe('resolvePlatformPreviewTarget for a draft with no channel', () => {
  const author = { handle: 'youraccount', name: 'Your Account' };

  it('shows a neutral preview with no unsupported-channel blocker', () => {
    const resolved = resolvePlatformPreviewTarget({
      author,
      caption: 'A draft not yet assigned to a channel',
      platform: UNASSIGNED_PREVIEW_PLATFORM,
    });

    expect(resolved.validation).toMatchObject({
      errors: [],
      valid: true,
      warnings: [],
    });
  });

  it('still validates once a real channel is selected', () => {
    const resolved = resolvePlatformPreviewTarget({
      author,
      caption: 'A caption with no media',
      platform: CredentialPlatform.INSTAGRAM,
    });

    expect(resolved.validation.valid).toBe(false);
    expect(resolved.validation.errors.length).toBeGreaterThan(0);
  });
});
