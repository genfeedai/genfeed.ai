import { queryClientWrapper } from '@app-tests/query-client.harness';
import {
  CredentialPlatform,
  IngredientCategory,
  TargetExecutionState,
} from '@genfeedai/contracts';
import type { IPost } from '@genfeedai/contracts/interfaces';
import { PostsService } from '@services/content/posts.service';
import { CredentialsService } from '@services/organization/credentials.service';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import PostDetailNeedsYou from './PostDetailNeedsYou';

vi.mock('next-intl', async () => ({
  useTranslations: (await import('@app-tests/next-intl.stub'))
    .translateFromCatalog,
  useFormatter: () => ({ dateTime: () => '18 December at 18:26 CET' }),
}));
vi.mock('@hooks/auth/use-auth-identity/use-auth-identity', async () => ({
  useAuthIdentity: (await import('@app-tests/query-client.harness'))
    .useTestViewer,
}));
const open = vi.fn();
const publish = vi.fn();
const retry = vi.fn();
const remove = vi.fn();
const create = vi.fn();
const quote = vi.fn();
const check = vi.fn();
const post = {
  id: 'source',
  credentialId: 'x-1',
  brandId: 'brand',
  platform: CredentialPlatform.TWITTER,
  scheduledDate: '2025-12-18T17:26:00Z',
  targetExecutionState: TargetExecutionState.PAUSED,
  targetError: {
    code: 'schedule_approval_refused',
    message: 'The video was too large for X.',
  },
  ingredients: [{ id: 'video', category: IngredientCategory.VIDEO }],
} as unknown as IPost;
const show = (changes: Partial<IPost> = {}, scheduleCheckedAt?: number) =>
  render(
    <PostDetailNeedsYou
      post={{ ...post, ...changes }}
      scheduleCheckedAt={scheduleCheckedAt}
      onReviewHref="/review"
      isPublished={false}
      onDelete={remove}
      onOpenDraft={open}
      onPublishNow={publish}
      onRetryPublish={retry}
    />,
    { wrapper: queryClientWrapper() },
  );
beforeEach(() => {
  vi.clearAllMocks();
  quote.mockResolvedValue({ credits: 2, version: '2026-01-03T10:00:00Z' });
  create.mockResolvedValue({ id: 'draft' });
  check.mockResolvedValue({
    conversion: null,
    isConvertible: true,
    diagnostics: [{ property: 'height' }],
  });
  vi.spyOn(PostsService, 'getInstance').mockReturnValue({
    quoteRecovery: quote,
    recoverDraft: create,
  } as unknown as PostsService);
  vi.spyOn(CredentialsService, 'getInstance').mockReturnValue({
    getVideoConversion: check,
  } as unknown as CredentialsService);
});
afterEach(() => vi.restoreAllMocks());

describe('stopped schedule recovery', () => {
  it('does not request a paid quote until a fresh read confirms a scheduled post is overdue', async () => {
    const timing = {
      targetExecutionState: TargetExecutionState.SCHEDULED,
      targetError: null,
      scheduledDate: new Date(Date.now() - 7200000).toISOString(),
    };
    const stale = show(timing);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(quote).not.toHaveBeenCalled();
    stale.unmount();
    show(timing, Date.now());
    expect(
      await screen.findByRole('button', {
        name: /Write a new version.*2 credits/,
      }),
    ).toBeEnabled();
  });

  it('explains the missed slot, quotes and creates exactly one draft without publishing', async () => {
    show();
    expect(
      screen.getByText('This post did not go out on X'),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/18 December at 18:26 CET.*The video was too large/),
    ).toBeInTheDocument();
    const button = await screen.findByRole('button', {
      name: /Write a new version.*2 credits/,
    });
    expect(create).not.toHaveBeenCalled();
    await userEvent.dblClick(button);
    expect(create.mock.calls).toEqual([
      ['source', { credits: 2, version: '2026-01-03T10:00:00Z' }],
    ]);
    expect(open.mock.calls).toEqual([['draft']]);
    expect(publish).not.toHaveBeenCalled();
  });
  it.each([
    [
      'tiktok_settings_rejected',
      'TikTok does not allow "Everyone" for this account. It allows: Only me. Choose one of these and try again.',
    ],
    [
      'content_rejected',
      'This privacy status is not available for this TikTok account.',
    ],
  ])(
    'says why TikTok refused the settings and that the same post can go out: %s',
    async (code, message) => {
      show({
        platform: CredentialPlatform.TIKTOK,
        targetExecutionState: TargetExecutionState.FAILED,
        targetError: { code, isRetryable: false, message },
      });

      expect(await screen.findByText(new RegExp(message))).toBeInTheDocument();
      expect(
        screen.getByText(/pick a new time and press Schedule/),
      ).toBeInTheDocument();
    },
  );
  it('puts the post itself first when the brand Policy held it', async () => {
    check.mockResolvedValue({
      conversion: { state: 'ready' },
      diagnostics: [],
      isConvertible: true,
    });
    show({
      targetExecutionState: TargetExecutionState.FAILED,
      targetError: {
        code: 'publish_validation_failed',
        isRetryable: false,
        message: 'This post is held: it breaks the brand Policy.',
      },
      policyViolations: [
        {
          detail: 'Video is always reviewed by a member before it publishes.',
          rule: 'video_always_reviewed',
        },
        { detail: 'Sounds too formal.', rule: 'guardrail' },
      ],
    });
    await screen.findByRole('button', {
      name: /Write a new version.*2 credits/,
    });
    expect(
      screen.getByText(/Video is always reviewed by a member/),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Sounds too formal/)).not.toBeInTheDocument();
    expect(
      screen.getByText(/pick a new time and press Schedule/),
    ).toBeInTheDocument();
    const names = screen
      .getAllByRole('button')
      .map((button) => button.textContent);
    expect(names[0]).toBe('Post now');
    await userEvent.click(screen.getByRole('button', { name: 'Post now' }));
    expect(retry).toHaveBeenCalledOnce();
    expect(create).not.toHaveBeenCalled();
  });
  it('uses the post publish and delete flows for a convertible video', async () => {
    show();
    await userEvent.click(
      await screen.findByRole('button', { name: 'Convert and post now' }),
    );
    expect(publish).toHaveBeenCalledOnce();
    await userEvent.click(screen.getByRole('button', { name: 'Delete post' }));
    expect(remove).toHaveBeenCalledOnce();
    expect(create).not.toHaveBeenCalled();
  });
  it('offers Post now for a ready copy before the missed date', async () => {
    check.mockResolvedValue({
      conversion: { state: 'ready' },
      diagnostics: [{}],
      isConvertible: true,
    });
    show({ scheduledDate: '2099-12-18T17:26:00Z' });
    expect(screen.getByText('This post won’t go out on X')).toBeInTheDocument();
    expect(
      await screen.findByRole('button', { name: 'Post now' }),
    ).toBeEnabled();
  });
  it('does not offer to post an unfixable video or guess a price', async () => {
    check.mockResolvedValue({
      conversion: null,
      diagnostics: [{}],
      isConvertible: false,
    });
    quote.mockRejectedValue(new Error('unavailable'));
    show();
    await screen.findByText(/couldn’t get the draft price/);
    expect(
      screen.getByRole('button', { name: 'Write a new version' }),
    ).toBeDisabled();
    expect(
      screen.queryByRole('button', { name: /post now/i }),
    ).not.toBeInTheDocument();
  });
  it('leaves automatic conversion alone while the job is still running', () => {
    show({
      targetExecutionState: TargetExecutionState.SCHEDULED,
      isConvertingVideo: true,
      targetError: undefined,
    });
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(quote).not.toHaveBeenCalled();
  });
  it('shows no recovery on an intentional pause', async () => {
    show({ targetError: null });
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(quote).not.toHaveBeenCalled();
  });
});
