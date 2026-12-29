import EvalCell from './EvalCell';
import '@testing-library/jest-dom/vitest';
import {
  Platform,
  PostStatus,
  TargetExecutionState,
} from '@genfeedai/contracts';
import type { IPost } from '@genfeedai/contracts/interfaces';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import PostsGrid, {
  type PostCardAction,
} from '@/features/posts/list/components/PostsGrid';

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');

  return {
    useLocale: () => 'en',
    useTranslations: (namespace: string) =>
      namespace === 'pages.posts.list.gridCards' ||
      namespace === 'pages.posts.list.admin.status'
        ? translateFromCatalog(namespace)
        : (key: string) => key,
  };
});

const mediaMocks = vi.hoisted(() => ({
  grants: {} as Record<
    string,
    { expiresAt: string | null; state: string; url: string | null } | null
  >,
}));

vi.mock('@genfeedai/hooks/media/use-authorized-media-preview', () => ({
  useAuthorizedMediaPreview: (ingredient: { id: string } | null) =>
    ingredient ? (mediaMocks.grants[ingredient.id] ?? null) : null,
}));

const pushMock = vi.fn();
const evaluateMock = vi.fn();
const primaryActionOnClick = vi.fn();
const deleteActionOnClick = vi.fn();
const openPostDetailMock = vi.fn();

vi.mock('next/navigation', () => ({
  useParams: () => ({ brandSlug: 'paperclip', orgSlug: 'genfeed-ai' }),
  usePathname: () => '/genfeed-ai/paperclip/publishing',
  useRouter: () => ({
    push: pushMock,
  }),
  useSearchParams: () => new URLSearchParams(''),
}));

vi.mock('@/hooks/ui/evaluation/use-evaluation/use-evaluation', () => ({
  useEvaluation: () => ({
    evaluate: evaluateMock,
    evaluation: null,
    isEvaluating: false,
  }),
}));

const primaryAction: PostCardAction = {
  icon: <>E</>,
  key: 'edit',
  label: 'Edit post',
  onClick: primaryActionOnClick,
};

const deleteAction: PostCardAction = {
  destructive: true,
  icon: <>D</>,
  key: 'delete',
  label: 'Delete post',
  onClick: deleteActionOnClick,
};

const basePost = {
  description: 'A draft post preview that should render cleanly.',
  id: 'post-1',
  ingredients: [
    {
      cdnUrl: 'https://cdn.example.com/tweet-image.jpg',
      id: 'ingredient-1',
      metadataLabel: 'Tweet image',
    },
  ],
  platform: Platform.TWITTER,
  platformUrl: 'https://x.com/genfeedai/status/123',
  status: PostStatus.DRAFT,
} as IPost;

describe('PostsGrid', () => {
  beforeEach(() => {
    pushMock.mockReset();
    evaluateMock.mockReset();
    primaryActionOnClick.mockReset();
    deleteActionOnClick.mockReset();
    openPostDetailMock.mockReset();
    mediaMocks.grants = {};
    global.ResizeObserver = class ResizeObserver {
      disconnect() {}
      observe() {}
      unobserve() {}
    } as typeof ResizeObserver;
  });

  it('says a scheduled card is still converting its video', () => {
    render(
      <PostsGrid
        posts={[
          {
            ...basePost,
            isConvertingVideo: true,
            status: PostStatus.SCHEDULED,
            targetExecutionState: TargetExecutionState.SCHEDULED,
          } as IPost,
        ]}
        onPostEvaluated={vi.fn()}
        primaryAction={primaryAction}
        secondaryActions={[]}
      />,
    );

    expect(screen.getByText('convertingBadge')).toBeInTheDocument();
  });

  it('draws the card image from the refreshed grant, not the response URL', () => {
    mediaMocks.grants['ingredient-1'] = {
      expiresAt: '2026-12-04T09:00:00.000Z',
      state: 'READY',
      url: 'https://cdn.example.com/tweet-image.jpg?Signature=fresh',
    };

    render(
      <PostsGrid
        posts={[basePost]}
        onPostEvaluated={vi.fn()}
        primaryAction={primaryAction}
        secondaryActions={[]}
      />,
    );

    expect(screen.getByAltText('Tweet image')).toHaveAttribute(
      'src',
      'https://cdn.example.com/tweet-image.jpg?Signature=fresh',
    );
  });

  it('shows a placeholder instead of a broken image when the image fails to load', () => {
    mediaMocks.grants['ingredient-1'] = {
      expiresAt: '2026-12-04T09:00:00.000Z',
      state: 'READY',
      url: 'https://cdn.example.com/tweet-image.jpg?Signature=expired',
    };

    render(
      <PostsGrid
        posts={[basePost]}
        onPostEvaluated={vi.fn()}
        primaryAction={primaryAction}
        secondaryActions={[]}
      />,
    );

    fireEvent.error(screen.getByAltText('Tweet image'));

    expect(screen.queryByAltText('Tweet image')).not.toBeInTheDocument();
    expect(
      screen.getByRole('img', { name: 'Tweet image' }),
    ).toBeInTheDocument();
  });

  it('renders a primary edit action without a visible delete button', () => {
    render(
      <PostsGrid
        posts={[basePost]}
        onPostEvaluated={vi.fn()}
        primaryAction={primaryAction}
        secondaryActions={[deleteAction]}
      />,
    );

    const editButton = screen
      .getAllByRole('button', { name: /edit post/i })
      .find((element) => element.tagName === 'BUTTON');

    expect(editButton).toBeInTheDocument();
    expect(
      screen.queryByRole('button', {
        name: /delete post/i,
      }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: /evaluate/i }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('link', { name: /view on x/i }),
    ).not.toBeInTheDocument();
  });

  it('reads Delivered, not Posted, for an Inbox receipt', () => {
    render(
      <PostsGrid
        posts={[
          {
            ...basePost,
            isProviderDraft: true,
            platform: Platform.TIKTOK,
            status: PostStatus.PUBLIC,
            targetExecutionState: TargetExecutionState.PUBLISHED,
          } as IPost,
        ]}
        onPostEvaluated={vi.fn()}
        primaryAction={primaryAction}
        secondaryActions={[]}
      />,
    );

    // The stubbed translator in this file renders the message key.
    expect(screen.getByText('tiktokInboxDelivered')).toBeInTheDocument();
    expect(screen.queryByText(/^posted$/i)).not.toBeInTheDocument();
  });

  it('reads as a provider draft, not Posted, for a Dev.to draft', () => {
    render(
      <PostsGrid
        posts={[
          {
            ...basePost,
            isProviderDraft: true,
            platform: Platform.DEV_TO,
            status: PostStatus.PUBLIC,
            targetExecutionState: TargetExecutionState.PUBLISHED,
          } as IPost,
        ]}
        onPostEvaluated={vi.fn()}
        primaryAction={primaryAction}
        secondaryActions={[]}
      />,
    );

    // The stubbed translator in this file renders the message key.
    expect(screen.getByText('providerDraft')).toBeInTheDocument();
    expect(screen.queryByText(/^posted$/i)).not.toBeInTheDocument();
  });

  it('reads as deleted, not Posted, once the network lost the post', () => {
    render(
      <PostsGrid
        posts={[
          {
            ...basePost,
            platform: Platform.INSTAGRAM,
            removedFromPlatformAt: '2026-12-24T12:00:00.000Z',
            status: PostStatus.PUBLIC,
            targetExecutionState: TargetExecutionState.PUBLISHED,
          } as IPost,
        ]}
        onPostEvaluated={vi.fn()}
        primaryAction={primaryAction}
        secondaryActions={[]}
      />,
    );

    // The stubbed translator in this file renders the message key.
    expect(screen.getByText('removed.label')).toBeInTheDocument();
    expect(screen.queryByText(/^posted$/i)).not.toBeInTheDocument();
  });

  it('renders compact rows without thumbnails and promotes retry for a failed post', () => {
    const retry = {
      key: 'retry',
      icon: <>R</>,
      label: 'Retry publishing',
      onClick: vi.fn(),
    };
    render(
      <PostsGrid
        posts={[{ ...basePost, status: PostStatus.FAILED }]}
        view="list"
        onPostEvaluated={vi.fn()}
        primaryAction={primaryAction}
        secondaryActions={[retry]}
      />,
    );
    expect(screen.queryByRole('img')).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Edit post' }),
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Retry publishing/ }));
    expect(retry.onClick).toHaveBeenCalledOnce();
  });

  it('links each card to the post detail route', () => {
    render(
      <PostsGrid
        posts={[basePost]}
        onPostEvaluated={vi.fn()}
        primaryAction={primaryAction}
      />,
    );

    // A real anchor, not a click handler: the router prefetches the detail
    // route before the click and cmd-click opens it in a new tab.
    // `useOrgUrl` scopes the href to the active org/brand route params.
    expect(
      screen.getByRole('link', { name: /a draft post preview/i }),
    ).toHaveAttribute('href', '/genfeed-ai/paperclip/publishing/posts/post-1');
  });

  it('uses the contextual open callback when provided', () => {
    render(
      <PostsGrid
        posts={[basePost]}
        onPostEvaluated={vi.fn()}
        onOpenPostDetail={openPostDetailMock}
        primaryAction={primaryAction}
      />,
    );

    fireEvent.click(
      screen.getByRole('button', { name: /a draft post preview/i }),
    );

    expect(openPostDetailMock).toHaveBeenCalledWith(basePost);
    // The callback opens a modal in place, so the heading stays a button.
    expect(
      screen.queryByRole('link', { name: /a draft post preview/i }),
    ).not.toBeInTheDocument();
  });

  it('keeps delete inside the overflow menu', () => {
    render(
      <PostsGrid
        posts={[basePost]}
        onPostEvaluated={vi.fn()}
        primaryAction={primaryAction}
        secondaryActions={[deleteAction]}
      />,
    );

    const trigger = screen.getByRole('button', { name: /more post actions/i });
    fireEvent.pointerDown(trigger);
    fireEvent.click(trigger);
    fireEvent.click(screen.getByRole('menuitem', { name: /delete post/i }));

    expect(deleteActionOnClick).toHaveBeenCalledWith(basePost);
  });
});

describe('shared post evaluation control', () => {
  it.each(['table', 'grid'] as const)(
    'preserves %s click behavior and reports zero scores',
    async (presentation) => {
      const onEvaluated = vi.fn();
      const onParentClick = vi.fn();
      evaluateMock.mockResolvedValue({ data: { overallScore: 0 } });
      render(
        <div onClick={onParentClick}>
          <EvalCell
            post={basePost}
            onEvaluated={onEvaluated}
            presentation={presentation}
          />
        </div>,
      );
      fireEvent.click(screen.getByRole('button'));
      await waitFor(() =>
        expect(onEvaluated).toHaveBeenCalledWith(basePost.id, 0),
      );
      expect(onParentClick).toHaveBeenCalledTimes(
        presentation === 'grid' ? 0 : 1,
      );
    },
  );

  it('shows an existing zero score instead of evaluating again', () => {
    evaluateMock.mockReset();
    render(
      <EvalCell post={{ ...basePost, evalScore: 0 }} onEvaluated={vi.fn()} />,
    );
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
    expect(evaluateMock).not.toHaveBeenCalled();
  });

  it('ticks a post for a bulk action without opening it', () => {
    const onToggleSelect = vi.fn();
    render(
      <PostsGrid
        posts={[basePost, { ...basePost, id: 'post-2' } as IPost]}
        onPostEvaluated={vi.fn()}
        onOpenPostDetail={openPostDetailMock}
        onToggleSelect={onToggleSelect}
        selectedIds={new Set(['post-2'])}
      />,
    );

    const boxes = screen.getAllByRole('checkbox', { name: 'selectPost' });
    expect(boxes).toHaveLength(2);
    expect(boxes[0]).not.toBeChecked();
    expect(boxes[1]).toBeChecked();

    fireEvent.click(boxes[0]);

    expect(onToggleSelect).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'post-1' }),
    );
    expect(openPostDetailMock).not.toHaveBeenCalled();
  });

  it('shows no checkboxes unless a bulk action is wired', () => {
    render(<PostsGrid posts={[basePost]} onPostEvaluated={vi.fn()} />);

    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
  });
});
