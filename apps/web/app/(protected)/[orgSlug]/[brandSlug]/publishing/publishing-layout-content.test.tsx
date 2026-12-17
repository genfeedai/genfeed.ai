import '@testing-library/jest-dom/vitest';
import { usePostsLayout } from '@contexts/posts/posts-layout-context';
import { PUBLISHING_CONTENT_REFRESH_EVENT } from '@genfeedai/contracts/constants';
import type {
  ModalArticleProps,
  ModalNewsletterProps,
  ModalPostProps,
} from '@props/modals/modal.props';
import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useEffect } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import PublishingLayoutContent from './publishing-layout-content';

const usePathnameMock = vi.fn();
const useRouterMock = vi.fn();
const useSearchParamsMock = vi.fn();
const modalCallbacks = vi.hoisted(() => ({
  articleMount: vi.fn(),
  article: undefined as ModalArticleProps['onCreated'],
  newsletter: undefined as ModalNewsletterProps['onCreated'] | undefined,
  post: undefined as ModalPostProps | undefined,
}));
const openModalMock = vi.fn();
const pushMock = vi.fn();
const hrefMock = vi.fn((path: string) => `/acme/main${path}`);

const sidebarNavigation = vi.hoisted(() => ({ pageLabel: '' }));

vi.mock(
  '@genfeedai/contexts/ui/sidebar-navigation-context',
  async (importOriginal) => {
    const actual =
      await importOriginal<
        typeof import('@genfeedai/contexts/ui/sidebar-navigation-context')
      >();
    return {
      ...actual,
      useSidebarNavigation: () => ({
        ...actual.useSidebarNavigation(),
        breadcrumbPageLabel: sidebarNavigation.pageLabel,
      }),
    };
  },
);

const brandMock = vi.hoisted(() => ({
  label: 'Acme Creator',
  credentials: [] as { id: string; platform: string }[],
}));

vi.mock('@contexts/user/brand-context/brand-context', () => ({
  useBrand: vi.fn(() => ({
    brandId: 'brand-1',
    credentials: brandMock.credentials,
    selectedBrand: { id: 'brand-1', label: brandMock.label },
  })),
}));

vi.mock('@helpers/ui/modal/modal.helper', () => ({
  // Referenced lazily: vi.mock is hoisted above the const declarations above,
  // so reading openModalMock eagerly here hits the temporal dead zone.
  openModal: (...args: unknown[]) => openModalMock(...args),
}));

vi.mock('@/components/lazy/modal/LazyModal', () => ({
  LazyModalArticle: (props: ModalArticleProps) => {
    modalCallbacks.articleMount();
    modalCallbacks.article = props.onCreated;
    return null;
  },
  LazyModalNewsletter: (props: ModalNewsletterProps) => {
    modalCallbacks.newsletter = props.onCreated;
    return null;
  },
  LazyModalPost: (props: ModalPostProps) => {
    modalCallbacks.post = props;
    return null;
  },
}));

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import(
    '../../../../../tests/next-intl.stub'
  );
  return { useTranslations: translateFromCatalog };
});

vi.mock('next/navigation', () => ({
  useParams: () => ({ brandSlug: 'acme-creator', orgSlug: 'acme-org' }),
  usePathname: () => usePathnameMock(),
  useRouter: () => useRouterMock(),
  useSearchParams: () => useSearchParamsMock(),
}));

vi.mock('@hooks/navigation/use-org-url', () => ({
  useOrgUrl: () => ({ href: hrefMock }),
}));

class MockIntersectionObserver {
  disconnect() {}
  observe() {}
  unobserve() {}
}

vi.stubGlobal('IntersectionObserver', MockIntersectionObserver);

function ToolbarFixture() {
  const { setLeadingNode, setFiltersNode, setOverflowNode } = usePostsLayout();
  useEffect(() => {
    setLeadingNode(<input aria-label="Search posts" />);
    setFiltersNode(<button type="button">Filter posts</button>);
    setOverflowNode(<button type="button">More actions</button>);
    return () => {
      setLeadingNode(null);
      setFiltersNode(null);
      setOverflowNode(null);
    };
  }, [setLeadingNode, setFiltersNode, setOverflowNode]);
  return <div>posts</div>;
}

function RefreshFixture({ reload }: { reload: () => void }) {
  const { setRefresh } = usePostsLayout();
  useEffect(() => {
    setRefresh(() => reload);
    return () => setRefresh(() => () => {});
  }, [reload, setRefresh]);
  return <div>posts</div>;
}

describe('PublishingLayoutContent', () => {
  beforeEach(() => {
    modalCallbacks.articleMount.mockClear();
    sidebarNavigation.pageLabel = '';
    brandMock.label = 'Acme Creator';
    brandMock.credentials = [];
    modalCallbacks.post = undefined;
    openModalMock.mockReset();
    pushMock.mockReset();
    hrefMock.mockClear();
    usePathnameMock.mockReturnValue('/publishing/posts');
    useRouterMock.mockReturnValue({ push: pushMock, refresh: vi.fn() });
    useSearchParamsMock.mockReturnValue(
      new URLSearchParams('platform=youtube'),
    );
  });

  it('puts existing search left and the "..." menu, refresh, filters, New post on the right', () => {
    render(
      <PublishingLayoutContent>
        <ToolbarFixture />
      </PublishingLayoutContent>,
    );
    const search = screen.getByRole('textbox', { name: 'Search posts' });
    expect(screen.getByTestId('section-topbar-leading')).toContainElement(
      search,
    );
    const controls = [
      search,
      screen.getByRole('button', { name: 'More actions' }),
      screen.getByRole('button', { name: /refresh/i }),
      screen.getByRole('button', { name: 'Filter posts' }),
      screen.getByRole('button', { name: /new post/i }),
    ];
    for (let index = 1; index < controls.length; index++) {
      expect(
        controls[index - 1].compareDocumentPosition(controls[index]) &
          Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
    }
  });

  it.each([
    ['Calendar', 'Calendar'],
    ['Posts', 'Posts'],
    ['', 'Publishing'],
  ])('names the page after the open menu item %j: %s', (pageLabel, title) => {
    sidebarNavigation.pageLabel = pageLabel;
    render(
      <PublishingLayoutContent>
        <div>calendar</div>
      </PublishingLayoutContent>,
    );

    expect(
      screen.getByRole('heading', { level: 1, name: title }),
    ).toBeInTheDocument();
  });

  it('lets Campaigns own their chrome instead of the Posts New post menu', () => {
    usePathnameMock.mockReturnValue('/acme/moonrise/publishing/campaigns');

    render(
      <PublishingLayoutContent>
        <div>campaign desk</div>
      </PublishingLayoutContent>,
    );

    expect(screen.getByText('campaign desk')).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: /new post/i }),
    ).not.toBeInTheDocument();
  });

  it.each([
    '/acme/moonrise/publishing/campaigns/campaign-1/calendar',
    '/acme/~/publishing/campaigns/campaign-1/calendar',
  ])('leaves modal ownership to the campaign calendar at %s', (pathname) => {
    usePathnameMock.mockReturnValue(pathname);
    render(
      <PublishingLayoutContent>
        <div>calendar</div>
      </PublishingLayoutContent>,
    );
    expect(modalCallbacks.articleMount).not.toHaveBeenCalled();
  });

  it.each(['/acme/~/publishing/overview', '/acme/main/publishing/overview'])(
    'keeps %s focused on monitoring',
    (pathname) => {
      usePathnameMock.mockReturnValue(pathname);
      render(<PublishingLayoutContent>Overview</PublishingLayoutContent>);
      expect(screen.getByRole('button', { name: /refresh/i })).toBeVisible();
      expect(screen.queryByRole('button', { name: /new post/i })).toBeNull();
    },
  );

  it('renders one New post button and leaves filters to the posts list', () => {
    render(
      <PublishingLayoutContent>
        <div>child content</div>
      </PublishingLayoutContent>,
    );

    expect(screen.getByText('child content')).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: /new post/i }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('link', { name: /new post/i }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'All statuses' }),
    ).not.toBeInTheDocument();
  });

  it('opens the unified composer without a format menu', async () => {
    const user = userEvent.setup();
    render(
      <PublishingLayoutContent>
        <div>posts</div>
      </PublishingLayoutContent>,
    );

    await user.click(screen.getByRole('button', { name: /new post/i }));

    expect(openModalMock).toHaveBeenCalledTimes(1);
    expect(openModalMock).toHaveBeenCalledWith('modal-post-compose');
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    expect(screen.queryByRole('menuitem')).not.toBeInTheDocument();
    expect(pushMock).not.toHaveBeenCalled();
  });

  it('mounts the composer with every connected account as a destination', () => {
    brandMock.credentials = [
      { id: 'cred-x', platform: 'twitter' },
      { id: 'cred-li', platform: 'linkedin' },
    ];
    render(
      <PublishingLayoutContent>
        <div>posts</div>
      </PublishingLayoutContent>,
    );

    expect(modalCallbacks.post?.isComposer).toBe(true);
    expect(modalCallbacks.post?.modalId).toBe('modal-post-compose');
    expect(modalCallbacks.post?.credentials?.map((c) => c.id)).toEqual([
      'cred-x',
      'cred-li',
    ]);
  });

  it('routes article and newsletter creation to their editors', () => {
    render(
      <PublishingLayoutContent>
        <div>posts</div>
      </PublishingLayoutContent>,
    );

    modalCallbacks.article?.(['article-1', 'article-2']);
    expect(pushMock).toHaveBeenLastCalledWith(
      '/acme/main/publishing/posts/article-1',
    );
    modalCallbacks.newsletter?.('newsletter-1');
    expect(pushMock).toHaveBeenLastCalledWith(
      '/acme/main/newsletter/issues/newsletter-1',
    );
  });

  it('skips the container chrome for organization-and-brand-scoped detail routes', () => {
    usePathnameMock.mockReturnValue(
      '/acme-org/acme-creator/publishing/posts/post-123',
    );
    useSearchParamsMock.mockReturnValue(new URLSearchParams(''));

    render(
      <PublishingLayoutContent>
        <div>detail content</div>
      </PublishingLayoutContent>,
    );

    expect(screen.getByText('detail content')).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: /new post/i }),
    ).not.toBeInTheDocument();
  });

  it('reloads the desk when posts change outside the page', () => {
    const reload = vi.fn();

    render(
      <PublishingLayoutContent>
        <RefreshFixture reload={reload} />
      </PublishingLayoutContent>,
    );
    act(() => {
      window.dispatchEvent(new Event(PUBLISHING_CONTENT_REFRESH_EVENT));
    });

    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('ignores the reload event on a post editor, which has no desk to reload', () => {
    const refresh = vi.fn();
    useRouterMock.mockReturnValue({ push: pushMock, refresh });
    usePathnameMock.mockReturnValue(
      '/acme-org/acme-creator/publishing/posts/post-123',
    );

    render(
      <PublishingLayoutContent>
        <div>detail content</div>
      </PublishingLayoutContent>,
    );
    act(() => {
      window.dispatchEvent(new Event(PUBLISHING_CONTENT_REFRESH_EVENT));
    });

    expect(refresh).not.toHaveBeenCalled();
  });
});
