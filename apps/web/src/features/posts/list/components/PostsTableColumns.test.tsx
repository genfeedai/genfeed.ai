import {
  PageScope,
  Platform,
  PostStatus,
  TargetExecutionState,
} from '@genfeedai/contracts';
import type { IPost } from '@genfeedai/contracts/interfaces';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@testing-library/jest-dom/vitest';
import { translateFromCatalog } from '@app-tests/next-intl.stub';
import { describe, expect, it, vi } from 'vitest';
import { buildPostsTableColumns } from './PostsTableColumns';

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return { useLocale: () => 'en', useTranslations: translateFromCatalog };
});

vi.mock('@genfeedai/hooks/media/use-authorized-media-preview', () => ({
  useAuthorizedMediaPreview: (ingredient: { id: string } | null) =>
    ingredient
      ? {
          expiresAt: '2026-12-04T09:00:00.000Z',
          id: ingredient.id,
          purpose: 'preview',
          state: 'READY',
          url: 'https://cdn.example.com/ingredients/images/img-1?Signature=fresh',
        }
      : null,
}));

function renderThumbnail(post: Partial<IPost>) {
  const column = buildPostsTableColumns({
    translate: translateFromCatalog('pages.posts.list.builders.columns'),
    browserTimezone: 'UTC',
    hasPublicPosts: false,
    onEvaluated: vi.fn(),
    onOpenIngredient: vi.fn(),
    onStatusChanged: vi.fn(),
    scope: PageScope.PUBLISHING,
  }).find((item) => item.key === 'thumbnail');

  return render(<div>{column?.render?.(post as IPost)}</div>);
}

function renderStatus(post: Partial<IPost>) {
  const column = buildPostsTableColumns({
    translate: translateFromCatalog('pages.posts.list.builders.columns'),
    browserTimezone: 'UTC',
    hasPublicPosts: false,
    onEvaluated: vi.fn(),
    onOpenIngredient: vi.fn(),
    onStatusChanged: vi.fn(),
    scope: PageScope.PUBLISHING,
  }).find((item) => item.key === 'status');

  return render(<div>{column?.render?.(post as IPost)}</div>);
}

describe('buildPostsTableColumns status', () => {
  it('shows only the Failed badge and keeps the reason in its tooltip', async () => {
    renderStatus({
      status: PostStatus.FAILED,
      targetError: { message: 'Daily Inbox quota reached' },
    } as Partial<IPost>);

    expect(screen.getByText('failed')).toBeInTheDocument();
    expect(
      screen.queryByText('Daily Inbox quota reached'),
    ).not.toBeInTheDocument();

    await userEvent.hover(screen.getByText('failed'));

    expect(
      (await screen.findAllByText('Daily Inbox quota reached')).length,
    ).toBeGreaterThan(0);
  });

  it.each([
    [Platform.TIKTOK, 'Delivered'],
    [Platform.DEV_TO, 'Draft on Dev.to'],
  ])('shows the draft badge for a draft delivered to %s', (platform, label) => {
    renderStatus({
      isProviderDraft: true,
      platform,
      status: PostStatus.PUBLIC,
    });

    expect(screen.getByText(label)).toBeInTheDocument();
  });

  it('says a published post is gone from its network', () => {
    renderStatus({
      platform: Platform.INSTAGRAM,
      removedFromPlatformAt: '2026-12-24T12:00:00.000Z',
      status: PostStatus.PUBLIC,
      targetExecutionState: TargetExecutionState.PUBLISHED,
    });

    expect(screen.getByText('Deleted')).toBeInTheDocument();
    expect(screen.queryByText(/published/i)).not.toBeInTheDocument();
  });

  it('says a scheduled post is still converting its video', () => {
    renderStatus({
      isConvertingVideo: true,
      status: PostStatus.SCHEDULED,
      targetExecutionState: TargetExecutionState.SCHEDULED,
    });

    expect(screen.getByText('Converting video')).toBeInTheDocument();
  });
});

describe('buildPostsTableColumns thumbnail', () => {
  it('draws the row image from the refreshed grant', () => {
    renderThumbnail({
      ingredients: [{ id: 'img-1', metadataLabel: 'Launch image' }],
    } as unknown as Partial<IPost>);

    expect(screen.getByAltText('Launch image')).toHaveAttribute(
      'src',
      'https://cdn.example.com/ingredients/images/img-1?Signature=fresh',
    );
  });
});
