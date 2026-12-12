import '@testing-library/jest-dom/vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import NewsletterWritePage from './NewsletterWritePage';

const mocks = vi.hoisted(() => ({
  post: vi.fn(),
  push: vi.fn(),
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
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: mocks.push }) }));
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
});
describe('Newsletter authoring', () => {
  it('saves a manual draft and opens the persisted issue in this brand', async () => {
    mocks.post.mockResolvedValue({ id: 'issue-1' });
    render(<NewsletterWritePage />);
    expect(screen.getByRole('button', { name: 'Save draft' })).toBeDisabled();
    compose();
    await waitFor(() =>
      expect(mocks.push).toHaveBeenCalledWith(
        '/acme/brand/newsletter/issues/issue-1',
      ),
    );
    expect(mocks.post).toHaveBeenCalledWith({
      label: 'Weekly update',
      topic: 'Weekly update',
      content: 'A real draft body',
      status: 'draft',
    });
  });

  it('keeps entered content when save fails and lets the author retry', async () => {
    mocks.post
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce({ id: 'issue-2' });
    render(<NewsletterWritePage />);
    compose();
    await screen.findByRole('alert');
    expect(screen.getByLabelText('Body')).toHaveValue('A real draft body');
    fireEvent.click(screen.getByRole('button', { name: 'Save draft' }));
    await waitFor(() =>
      expect(mocks.push).toHaveBeenCalledWith(
        '/acme/brand/newsletter/issues/issue-2',
      ),
    );
  });

  it('does not save without a brand scope', () => {
    mocks.brandId = undefined;
    render(<NewsletterWritePage />);
    compose();
    expect(mocks.post).not.toHaveBeenCalled();
  });
});
