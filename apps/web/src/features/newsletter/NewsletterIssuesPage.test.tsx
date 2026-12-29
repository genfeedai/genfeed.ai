import '@testing-library/jest-dom/vitest';
import {
  createTestQueryClient,
  queryClientWrapper,
} from '@app-tests/query-client.harness';
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import NewsletterIssuesPage from './NewsletterIssuesPage';

vi.mock('next-intl', async () => ({
  useTranslations: (await import('../../../tests/next-intl.stub'))
    .translateFromCatalog,
}));

const mocks = vi.hoisted(() => ({
  findAllPage: vi.fn(),
  brandId: 'brand-1',
  search: '',
  replace: vi.fn(),
}));
vi.mock('@hooks/auth/use-auth-identity/use-auth-identity', async () => ({
  useAuthIdentity: (await import('@app-tests/query-client.harness'))
    .useTestViewer,
}));
vi.mock('@hooks/auth/use-authed-service/use-authed-service', () => ({
  useAuthedService: () => async () => ({ findAllPage: mocks.findAllPage }),
}));
vi.mock('@hooks/navigation/use-collection-scope/use-collection-scope', () => ({
  useCollectionScope: () => ({ brandId: mocks.brandId }),
}));
vi.mock('@hooks/navigation/use-org-url', () => ({
  useOrgUrl: () => ({ href: (path: string) => `/acme/brand${path}` }),
}));
vi.mock('@services/content/newsletters.service', () => ({
  NewslettersService: { getInstance: vi.fn() },
}));
vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(mocks.search),
  useRouter: () => ({ replace: mocks.replace }),
  usePathname: () => '/acme/brand/newsletter/issues',
}));
vi.mock('@ui/layout/container/Container', () => ({
  default: ({
    children,
    right,
  }: {
    children: React.ReactNode;
    right: React.ReactNode;
  }) => (
    <div>
      {right}
      {children}
    </div>
  ),
}));
const emptyPage = {
  items: [],
  totalPages: 1,
  total: 0,
  page: 1,
  pageSize: 25,
  hasNext: false,
  hasPrevious: false,
};
function mount() {
  return render(<NewsletterIssuesPage />, {
    wrapper: queryClientWrapper(createTestQueryClient()),
  });
}
beforeEach(() => {
  vi.clearAllMocks();
  mocks.brandId = 'brand-1';
  mocks.search = '';
  mocks.findAllPage.mockResolvedValue(emptyPage);
});

describe('Newsletter issues', () => {
  it('loads this brand’s issues and opens saved issues through the newsletter editor', async () => {
    mocks.search = 'page=2';
    mocks.findAllPage.mockResolvedValue({
      ...emptyPage,
      items: [
        {
          id: 'issue-1',
          label: 'Weekly update',
          topic: 'News',
          status: 'draft',
        },
      ],
    });
    mount();
    expect(
      await screen.findByRole(
        'link',
        { name: /Weekly update/ },
        { timeout: 5000 },
      ),
    ).toHaveAttribute('href', '/acme/brand/newsletter/issues/issue-1');
    expect(mocks.findAllPage).toHaveBeenCalledWith(
      { brandId: 'brand-1', page: 2, limit: 25 },
      expect.any(AbortSignal),
    );
  });
  it('offers authoring for a real empty audience without invented issues', async () => {
    mount();
    expect(await screen.findByText('Write your first issue')).toBeVisible();
    expect(
      screen.getAllByRole('link', { name: 'Write issue' })[0],
    ).toHaveAttribute('href', '/acme/brand/newsletter/write');
  });
  it('can retry a failed list without showing a false first-use state', async () => {
    mocks.findAllPage
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce(emptyPage);
    mount();
    expect(
      within(await screen.findByRole('alert')).getByRole('heading'),
    ).toBeVisible();
    expect(
      screen.queryByText('Write your first issue'),
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() =>
      expect(screen.getByText('Write your first issue')).toBeVisible(),
    );
  });
});
