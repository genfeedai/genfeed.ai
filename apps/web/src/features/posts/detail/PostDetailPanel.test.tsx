import '@testing-library/jest-dom/vitest';
import {
  ContextSidebarOutlet,
  ContextSidebarProvider,
} from '@contexts/ui/context-sidebar-context';
import { PageScope } from '@genfeedai/contracts';
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import PostDetailPanel from './PostDetailPanel';

const detailModule = vi.hoisted(() => {
  let release: () => void = () => {};
  const loaded = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { loaded, release: () => release(), requested: vi.fn() };
});

// Holds the detail's download open, and stands in for it with the real
// sanitizing component rendering hostile stored content.
vi.mock('@/features/posts/detail/post-detail', async () => {
  detailModule.requested();
  await detailModule.loaded;
  const { default: HtmlContent } = await import(
    '@ui/display/html-content/HtmlContent'
  );
  return {
    default: ({ postId }: { postId: string }) => (
      <div data-testid="post-detail">
        {postId}
        <HtmlContent content='<p>Stored body</p><img src="x" onerror="alert(1)">' />
      </div>
    ),
  };
});

vi.mock('next-intl', () => ({
  useTranslations: () => (key: string) => key,
}));

function renderPanel(postId: string | null) {
  return render(
    <ContextSidebarProvider>
      <ContextSidebarOutlet />
      <PostDetailPanel
        onClose={vi.fn()}
        postId={postId}
        scope={PageScope.PUBLISHING}
      />
    </ContextSidebarProvider>,
  );
}

describe('PostDetailPanel', () => {
  it('does not download the detail while no post is selected', () => {
    renderPanel(null);

    expect(detailModule.requested).not.toHaveBeenCalled();
    expect(screen.queryByTestId('post-detail-skeleton')).toBeNull();
  });

  it('renders only the skeleton until the detail has loaded, then sanitized content', async () => {
    const { container } = renderPanel('post-1');

    expect(
      await screen.findByTestId('post-detail-skeleton'),
    ).toBeInTheDocument();
    expect(screen.queryByTestId('post-detail')).toBeNull();
    expect(screen.queryByText('Stored body')).toBeNull();
    expect(container.querySelector('img, [onerror]')).toBeNull();

    detailModule.release();

    expect(await screen.findByText('Stored body')).toBeInTheDocument();
    expect(screen.queryByTestId('post-detail-skeleton')).toBeNull();
    expect(container.querySelector('[onerror]')).toBeNull();
  });
});
