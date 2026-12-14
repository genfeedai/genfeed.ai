import '@testing-library/jest-dom/vitest';
import {
  createTestQueryClient,
  queryClientWrapper,
} from '@app-tests/query-client.harness';
import { render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import PublishingContentEditorPage from './PublishingContentEditorPage';

function notFound(): Error {
  const error = new Error('not found');
  error.name = 'ServiceOperationError';
  Object.assign(error, { status: 404 });
  return error;
}

const mocks = vi.hoisted(() => ({
  articleFindOne: vi.fn(),
  authedServiceError: null as Error | null,
  isReady: true,
  newsletterFindOne: vi.fn(),
  postFindOne: vi.fn(),
  redirect: vi.fn(),
}));

// Next's redirect throws to unwind the render; a recorder is enough here.
vi.mock('next/navigation', () => ({ redirect: mocks.redirect }));

interface EditorMockProps {
  artifactId: string;
}

interface PostDetailMockProps {
  postId: string;
  presentation?: string;
  scope: string;
}

vi.mock(
  '@app/(protected)/[orgSlug]/[brandSlug]/edit/article/[id]/content',
  () => ({
    default: ({ artifactId }: EditorMockProps) => (
      <div data-testid="article-editor">{artifactId}</div>
    ),
  }),
);

vi.mock(
  '@app/(protected)/[orgSlug]/[brandSlug]/edit/newsletter/[id]/content',
  () => ({
    default: ({ artifactId }: EditorMockProps) => (
      <div data-testid="newsletter-editor">{artifactId}</div>
    ),
  }),
);

vi.mock('@/features/posts/detail/post-detail', () => ({
  default: ({ postId, presentation, scope }: PostDetailMockProps) => (
    <div
      data-testid="post-detail"
      data-presentation={presentation}
      data-scope={scope}
    >
      {postId}
    </div>
  ),
}));

vi.mock('@hooks/navigation/use-org-url', () => ({
  useOrgUrl: () => ({ href: (path: string) => `/acme/studio${path}` }),
}));

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@/../tests/next-intl.stub');
  return {
    useTranslations: (namespace: string) => translateFromCatalog(namespace),
  };
});

vi.mock('@contexts/user/brand-context/brand-context', () => ({
  useBrand: () => ({ isReady: mocks.isReady }),
}));

vi.mock('@hooks/auth/use-auth-identity/use-auth-identity', async () => ({
  useAuthIdentity: (await import('@app-tests/query-client.harness'))
    .useTestViewer,
}));

vi.mock('@hooks/auth/use-authed-service/use-authed-service', () => ({
  useAuthedService: (factory: (token: string) => unknown) => {
    return async () => {
      if (mocks.authedServiceError) {
        throw mocks.authedServiceError;
      }
      return factory('token');
    };
  },
}));

vi.mock('@genfeedai/services/content/posts.service', () => ({
  PostsService: {
    getInstance: () => ({ findOne: mocks.postFindOne }),
  },
}));

vi.mock('@services/content/articles.service', () => ({
  ArticlesService: {
    getInstance: () => ({ findOne: mocks.articleFindOne }),
  },
}));

vi.mock('@services/content/newsletters.service', () => ({
  NewslettersService: {
    getInstance: () => ({ findOne: mocks.newsletterFindOne }),
  },
}));

function renderPage(contentId: string) {
  return render(<PublishingContentEditorPage contentId={contentId} />, {
    wrapper: queryClientWrapper(createTestQueryClient()),
  });
}

describe('PublishingContentEditorPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.authedServiceError = null;
    mocks.isReady = true;
    mocks.postFindOne.mockRejectedValue(notFound());
    mocks.articleFindOne.mockRejectedValue(notFound());
    mocks.newsletterFindOne.mockRejectedValue(notFound());
  });

  it('mounts PostDetail when the id is a post (no kind query)', async () => {
    mocks.postFindOne.mockResolvedValue({ id: 'content-1' });

    renderPage('content-1');

    expect(await screen.findByTestId('post-detail')).toHaveTextContent(
      'content-1',
    );
    expect(mocks.postFindOne).toHaveBeenCalledTimes(1);
    expect(mocks.redirect).not.toHaveBeenCalled();
    expect(mocks.articleFindOne).not.toHaveBeenCalled();
    expect(mocks.newsletterFindOne).not.toHaveBeenCalled();
    expect(screen.getByTestId('post-detail')).toHaveAttribute(
      'data-presentation',
      'page',
    );
  });

  it('opens a thread reply or first comment as part of its parent post', async () => {
    mocks.postFindOne.mockResolvedValue({
      id: 'reply-1',
      parentId: 'parent-1',
    });

    renderPage('reply-1');

    await waitFor(() => {
      expect(mocks.redirect).toHaveBeenCalledWith(
        '/acme/studio/publishing/posts/parent-1',
      );
    });
  });

  it('mounts the article editor when the id is an article, without ?kind=', async () => {
    mocks.articleFindOne.mockResolvedValue({ id: 'article-1' });

    renderPage('article-1');

    expect(await screen.findByTestId('article-editor')).toHaveTextContent(
      'article-1',
    );
    expect(screen.queryByTestId('post-detail')).not.toBeInTheDocument();
  });

  it('mounts the newsletter editor when the id is a newsletter', async () => {
    mocks.newsletterFindOne.mockResolvedValue({ id: 'nl-1' });

    renderPage('nl-1');

    expect(await screen.findByTestId('newsletter-editor')).toHaveTextContent(
      'nl-1',
    );
  });

  it('shows not found when no entity owns the id', async () => {
    renderPage('missing');

    await waitFor(() => {
      expect(
        screen.getByRole('heading', { name: 'Content not found' }),
      ).toBeVisible();
    });
    expect(
      screen.getByText(
        'It may have been deleted, or it belongs to another organization or brand.',
      ),
    ).toBeVisible();
    expect(screen.getByRole('link', { name: 'Back to posts' })).toHaveAttribute(
      'href',
      '/acme/studio/publishing/posts',
    );
  });

  it('shows no header strip in the not found state', async () => {
    renderPage('missing');

    await screen.findByTestId('post-detail-unavailable');
    expect(screen.queryByRole('heading', { level: 1 })).not.toBeInTheDocument();
    expect(screen.queryByText('Content')).not.toBeInTheDocument();
  });

  it('opens a post without waiting for the brand scope', async () => {
    mocks.isReady = false;
    mocks.postFindOne.mockResolvedValue({ id: 'content-1' });

    renderPage('content-1');

    expect(await screen.findByTestId('post-detail')).toBeVisible();
  });

  it('holds the article probe until the brand scope is ready', async () => {
    mocks.isReady = false;

    renderPage('article-1');

    await waitFor(() => {
      expect(mocks.postFindOne).toHaveBeenCalled();
    });
    expect(await screen.findByTestId('post-detail-skeleton')).toBeVisible();
    expect(screen.queryByRole('heading')).not.toBeInTheDocument();
    expect(mocks.articleFindOne).not.toHaveBeenCalled();
    expect(
      screen.queryByRole('heading', { name: 'Content not found' }),
    ).not.toBeInTheDocument();
  });

  it('shows the post skeleton, not a heading, while the post is in flight', () => {
    mocks.postFindOne.mockReturnValue(new Promise(() => undefined));

    renderPage('content-1');

    expect(screen.getByTestId('post-detail-skeleton')).toBeVisible();
    expect(screen.queryByRole('heading')).not.toBeInTheDocument();
  });

  it('does not treat a failed article read as a missing id', async () => {
    mocks.articleFindOne.mockRejectedValue(new Error('network down'));

    renderPage('article-1');

    await waitFor(() => {
      expect(
        screen.getByRole('heading', { name: "Couldn't load this content" }),
      ).toBeVisible();
    });
    expect(
      screen.queryByRole('heading', { name: 'Content not found' }),
    ).not.toBeInTheDocument();
  });

  it('does not treat a failed post read as a missing post', async () => {
    mocks.postFindOne.mockRejectedValue(new Error('network down'));

    renderPage('content-1');

    await waitFor(() => {
      expect(
        screen.getByRole('heading', { name: "Couldn't load this content" }),
      ).toBeVisible();
    });
    expect(
      screen.queryByRole('heading', { name: 'Content not found' }),
    ).not.toBeInTheDocument();
  });
});
