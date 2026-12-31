import { CredentialPlatform, TargetExecutionState } from '@genfeedai/contracts';
import type { IPost } from '@genfeedai/contracts/interfaces';
import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import PostSidebarWhenDock from '@/features/posts/components/posts/post-detail-sidebar/PostSidebarWhenDock';

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');

  return { useTranslations: translateFromCatalog };
});

vi.mock('next/navigation', () => ({
  usePathname: () => '/posts/post-1',
  useRouter: () => ({ prefetch: vi.fn(), push: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => ({ toString: () => '' }),
}));

const post = {
  id: 'post-1',
  platform: CredentialPlatform.INSTAGRAM,
} as unknown as IPost;

const baseProps = {
  browserTimezone: 'Europe/Malta',
  isPublished: false,
  isSavingSchedule: false,
  isScheduleDirty: false,
  onPublishNow: vi.fn(),
  onScheduleChange: vi.fn(),
  onScheduleSave: vi.fn(),
  post,
  scheduleDraft: '',
};

describe('PostSidebarWhenDock', () => {
  it('offers the draft link and no publish or schedule action for a provider draft', () => {
    render(
      <PostSidebarWhenDock
        {...baseProps}
        isPublished
        post={
          {
            externalId: 'article-1',
            id: 'post-1',
            platform: CredentialPlatform.DEV_TO,
            targetExecutionState: TargetExecutionState.PUBLISHED,
            url: 'https://dev.to/me/title-temp-slug-1',
          } as Partial<IPost> as IPost
        }
      />,
    );

    expect(screen.getByRole('link', { name: /Dev\.to/ })).toHaveAttribute(
      'href',
      'https://dev.to/me/title-temp-slug-1',
    );
    expect(screen.queryByText('Published')).not.toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it('keeps one direct publish button for non-TikTok targets', () => {
    render(<PostSidebarWhenDock {...baseProps} />);

    expect(screen.getByRole('button', { name: 'Publish now' })).toBeVisible();
    expect(screen.queryByTestId('post-when-readiness')).toBeNull();
    expect(
      screen.queryByRole('button', {
        name: 'More TikTok publishing options',
      }),
    ).not.toBeInTheDocument();
  });

  it('switches to Schedule, with no button until a date is chosen', async () => {
    const user = userEvent.setup();
    const onScheduleSave = vi.fn();
    const { rerender } = render(
      <PostSidebarWhenDock {...baseProps} onScheduleSave={onScheduleSave} />,
    );

    await user.click(screen.getByRole('radio', { name: 'Schedule' }));

    expect(screen.queryByRole('button', { name: 'Schedule' })).toBeNull();
    expect(
      screen.queryByRole('button', { name: 'Publish now' }),
    ).not.toBeInTheDocument();
    expect(screen.getByTestId('post-when-readiness')).toHaveTextContent(
      'Choose a date and time',
    );

    rerender(
      <PostSidebarWhenDock
        {...baseProps}
        isScheduleDirty
        onScheduleSave={onScheduleSave}
        scheduleDraft="2026-10-20T10:00:00.000Z"
      />,
    );

    expect(screen.getByRole('button', { name: 'Schedule' })).toBeEnabled();
    fireEvent.click(screen.getByRole('button', { name: 'Schedule' }));
    expect(onScheduleSave).toHaveBeenCalledTimes(1);
  });

  it('offers no button on a scheduled post until its time changes, then Reschedule', () => {
    const scheduled = {
      ...post,
      scheduledDate: '2026-10-20T10:00:00.000Z',
    } as IPost;
    const { rerender } = render(
      <PostSidebarWhenDock
        {...baseProps}
        post={scheduled}
        scheduleDraft="2026-10-20T10:00:00.000Z"
      />,
    );
    expect(screen.queryByRole('button', { name: /schedule/i })).toBeNull();

    rerender(
      <PostSidebarWhenDock
        {...baseProps}
        isScheduleDirty
        post={scheduled}
        scheduleDraft="2026-10-21T10:00:00.000Z"
      />,
    );
    expect(screen.getByRole('button', { name: 'Reschedule' })).toBeEnabled();
  });

  it('blocks Publish now and asks to connect a channel when none is connected', () => {
    render(
      <PostSidebarWhenDock
        {...baseProps}
        connectChannelHref="/acme/brand/settings/profile"
        isChannelConnected={false}
      />,
    );

    expect(screen.getByRole('button', { name: 'Publish now' })).toBeDisabled();
    expect(screen.getByTestId('post-when-readiness')).toHaveTextContent(
      'Connect a channel to publish',
    );
    expect(
      screen.getByRole('link', { name: 'Connect a channel' }),
    ).toHaveAttribute('href', '/acme/brand/settings/profile');
  });

  it('blocks Schedule when no channel is connected, even with a date chosen', () => {
    render(
      <PostSidebarWhenDock
        {...baseProps}
        isChannelConnected={false}
        isScheduleDirty
        scheduleDraft="2026-10-20T10:00:00.000Z"
      />,
    );

    expect(screen.getByRole('button', { name: 'Schedule' })).toBeDisabled();
  });

  it('asks to reconnect when the channel needs reconnecting', () => {
    render(
      <PostSidebarWhenDock
        {...baseProps}
        connectChannelHref="/acme/brand/settings/profile"
        isChannelConnected={false}
        isChannelReconnectNeeded
      />,
    );

    expect(screen.getByTestId('post-when-readiness')).toHaveTextContent(
      'Reconnect the channel to publish',
    );
    expect(
      screen.getByRole('link', { name: 'Reconnect channel' }),
    ).toBeVisible();
  });

  it('shows no connect link while a channel is connected', () => {
    render(
      <PostSidebarWhenDock
        {...baseProps}
        connectChannelHref="/acme/brand/settings/profile"
      />,
    );

    expect(screen.getByRole('button', { name: 'Publish now' })).toBeEnabled();
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
  });

  it('disables Publish now while a blocking save runs', () => {
    render(<PostSidebarWhenDock {...baseProps} isPublishBlocked />);

    expect(screen.getByRole('button', { name: 'Publish now' })).toBeDisabled();
  });

  it('disables Schedule while a blocking save runs', () => {
    render(
      <PostSidebarWhenDock
        {...baseProps}
        isPublishBlocked
        isScheduleDirty
        scheduleDraft="2026-10-20T10:00:00.000Z"
      />,
    );

    expect(screen.getByRole('button', { name: 'Schedule' })).toBeDisabled();
  });

  it('opens in Schedule mode when a schedule already exists', () => {
    render(
      <PostSidebarWhenDock
        {...baseProps}
        scheduleDraft="2026-10-20T10:00:00.000Z"
      />,
    );

    expect(screen.getByRole('radio', { name: 'Schedule' })).toBeChecked();
  });

  it('switches to Schedule when an existing schedule loads after the first render', () => {
    const { rerender } = render(
      <PostSidebarWhenDock {...baseProps} scheduleDraft="" />,
    );
    expect(screen.getByRole('radio', { name: 'Now' })).toBeChecked();

    rerender(
      <PostSidebarWhenDock
        {...baseProps}
        scheduleDraft="2026-10-20T10:00:00.000Z"
      />,
    );

    expect(screen.getByRole('radio', { name: 'Schedule' })).toBeChecked();
  });

  it('keeps the mode the user picked when a schedule loads later', async () => {
    const user = userEvent.setup();
    const { rerender } = render(
      <PostSidebarWhenDock {...baseProps} scheduleDraft="" />,
    );
    // A real choice: leave the default, then come back to Now.
    await user.click(screen.getByRole('radio', { name: 'Schedule' }));
    await user.click(screen.getByRole('radio', { name: 'Now' }));

    rerender(
      <PostSidebarWhenDock
        {...baseProps}
        scheduleDraft="2026-10-20T10:00:00.000Z"
      />,
    );

    expect(screen.getByRole('radio', { name: 'Now' })).toBeChecked();
  });

  it('disables publishing and names the missing item while TikTok is not ready', () => {
    render(
      <PostSidebarWhenDock
        {...baseProps}
        isTikTokReady={false}
        post={{ ...post, platform: CredentialPlatform.TIKTOK } as IPost}
      />,
    );

    expect(screen.getByRole('button', { name: 'Publish now' })).toBeDisabled();
    expect(screen.getByTestId('post-when-readiness')).toHaveTextContent(
      'Finish TikTok settings',
    );
  });

  it('still offers the TikTok app, which needs no settings, while TikTok is not ready', () => {
    render(
      <PostSidebarWhenDock
        {...baseProps}
        isTikTokReady={false}
        onPublishViaTikTokApp={vi.fn()}
        post={{ ...post, platform: CredentialPlatform.TIKTOK } as IPost}
      />,
    );

    expect(
      screen.getByRole('button', { name: 'Publish to TikTok' }),
    ).toBeDisabled();
    expect(
      screen.getByRole('button', { name: 'More TikTok publishing options' }),
    ).toBeEnabled();
  });

  it('renders TikTok direct publish as the primary half of one split action', () => {
    render(
      <PostSidebarWhenDock
        {...baseProps}
        isTikTokReady
        onPublishViaTikTokApp={vi.fn()}
        post={{ ...post, platform: CredentialPlatform.TIKTOK } as IPost}
      />,
    );

    expect(
      screen.getByRole('button', { name: 'Publish to TikTok' }),
    ).toBeEnabled();
    expect(
      screen.getByRole('button', {
        name: 'More TikTok publishing options',
      }),
    ).toBeVisible();
    expect(
      screen.getByRole('link', { name: 'Music Usage Confirmation' }),
    ).toHaveAttribute(
      'href',
      'https://www.tiktok.com/legal/page/global/music-usage-confirmation/en',
    );
    expect(
      screen.queryByRole('button', { name: 'Publish via TikTok App' }),
    ).not.toBeInTheDocument();
  });

  it('explains and triggers the TikTok app handoff from the dropdown', async () => {
    const onPublishViaTikTokApp = vi.fn();
    render(
      <PostSidebarWhenDock
        {...baseProps}
        isTikTokReady
        onPublishViaTikTokApp={onPublishViaTikTokApp}
        post={{ ...post, platform: CredentialPlatform.TIKTOK } as IPost}
      />,
    );

    fireEvent.pointerDown(
      screen.getByRole('button', {
        name: 'More TikTok publishing options',
      }),
      { button: 0 },
    );

    expect(await screen.findByText('Publish via TikTok App')).toBeVisible();
    expect(
      screen.getByText(
        'Add TikTok-licensed music or make final edits before publishing.',
      ),
    ).toBeVisible();

    fireEvent.click(screen.getByText('Publish via TikTok App'));

    expect(onPublishViaTikTokApp).toHaveBeenCalledTimes(1);
  });

  it('shows Published with a view link and no publish button once published', () => {
    render(
      <PostSidebarWhenDock
        {...baseProps}
        isPublished
        post={
          {
            ...post,
            publicationDate: '2026-10-10T10:00:00.000Z',
            url: 'https://instagram.com/p/abc',
          } as IPost
        }
      />,
    );

    expect(screen.getByText('Published')).toBeVisible();
    expect(screen.queryByText(/2026/)).not.toBeInTheDocument();
    expect(
      screen.getByRole('link', { name: 'View on Instagram' }),
    ).toHaveAttribute('href', 'https://instagram.com/p/abc');
    expect(
      screen.queryByRole('button', { name: 'Publish now' }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Schedule' }),
    ).not.toBeInTheDocument();
  });
});
