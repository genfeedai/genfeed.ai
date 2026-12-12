import '@testing-library/jest-dom/vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import NewsletterWritePage from './NewsletterWritePage';

vi.mock('next-intl', async () => ({
  useTranslations: (await import('../../../tests/next-intl.stub'))
    .translateFromCatalog,
}));

const mocks = vi.hoisted(() => ({
  post: vi.fn(),
  destination: '',
  saved: [] as Array<Record<string, unknown>>,
  brandId: 'brand-1' as string | undefined,
}));
vi.mock('@hooks/auth/use-authed-service/use-authed-service', () => ({
  useAuthedService: () => async () => ({ post: mocks.post }),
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
vi.mock('@tanstack/react-query', () => ({
  useQueryClient: () => ({ invalidateQueries: async () => {} }),
}));
vi.mock('next/navigation', () => ({
  useRouter: () => ({
    push: (destination: string) => {
      mocks.destination = destination;
    },
  }),
}));
vi.mock('@ui/layout/container/Container', () => ({
  default: ({ children }: { children: React.ReactNode }) => (
    <div>{children}</div>
  ),
}));

function compose() {
  fireEvent.change(screen.getByLabelText('Subject'), {
    target: { value: '  Weekly update  ' },
  });
  fireEvent.change(screen.getByLabelText('Body'), {
    target: { value: 'A real draft body' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Save draft' }));
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.brandId = 'brand-1';
  mocks.destination = '';
  mocks.saved = [];
  mocks.post.mockImplementation(async (draft) => {
    const issue = { ...draft, id: 'issue-1' };
    mocks.saved.push(issue);
    return issue;
  });
});
describe('Newsletter authoring', () => {
  it('saves a manual draft and opens the persisted issue in this brand', async () => {
    render(<NewsletterWritePage />);
    expect(screen.getByRole('button', { name: 'Save draft' })).toBeDisabled();
    compose();
    await waitFor(() =>
      expect(mocks.destination).toBe('/acme/brand/newsletter/issues/issue-1'),
    );
    expect(mocks.saved).toEqual([
      {
        label: 'Weekly update',
        topic: 'Weekly update',
        content: 'A real draft body',
        status: 'draft',
        id: 'issue-1',
      },
    ]);
  });

  it('keeps entered content when save fails and lets the author retry', async () => {
    mocks.post.mockRejectedValueOnce(new Error('offline'));
    render(<NewsletterWritePage />);
    compose();
    await screen.findByRole('alert');
    expect(screen.getByLabelText('Body')).toHaveValue('A real draft body');
    fireEvent.click(screen.getByRole('button', { name: 'Save draft' }));
    await waitFor(() =>
      expect(mocks.destination).toBe('/acme/brand/newsletter/issues/issue-1'),
    );
  });

  it('does not save without a brand scope', () => {
    mocks.brandId = undefined;
    render(<NewsletterWritePage />);
    compose();
    expect(mocks.saved).toEqual([]);
  });
});
