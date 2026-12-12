import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import NewsletterIssueContent from './newsletter-issue-content';

vi.mock(
  '@app/(protected)/[orgSlug]/[brandSlug]/edit/newsletter/[id]/content',
  () => ({
    default: ({ artifactId }: { artifactId: string }) => (
      <div>Editing issue {artifactId}</div>
    ),
  }),
);

describe('Newsletter issue route', () => {
  it('opens the requested persisted issue with the existing save and delivery editor', async () => {
    render(
      await NewsletterIssueContent({
        params: Promise.resolve({ id: 'saved-issue' }),
      }),
    );
    expect(screen.getByText('Editing issue saved-issue')).toBeDefined();
  });
});

vi.mock('@/features/newsletter/NewsletterScope', () => ({
  default: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
