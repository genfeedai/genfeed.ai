import '@testing-library/jest-dom/vitest';
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import NewsletterScope from './NewsletterScope';

const scope = vi.hoisted(() => ({
  brandId: undefined as string | undefined,
  isReady: false,
}));
vi.mock('@hooks/navigation/use-collection-scope/use-collection-scope', () => ({
  useCollectionScope: () => scope,
}));
vi.mock('next-intl', () => ({
  useTranslations: () => (key: string) =>
    key === 'loading'
      ? 'Loading newsletter…'
      : key === 'title'
        ? 'Newsletter'
        : 'Pick a brand from the brand switcher.',
}));

describe('Newsletter brand scope', () => {
  it('holds authoring until the brand scope resolves and asks for a brand on all-brands routes', () => {
    const { rerender } = render(
      <NewsletterScope>
        <p>Editor</p>
      </NewsletterScope>,
    );
    expect(screen.getByRole('status')).toHaveTextContent('Loading newsletter');
    expect(screen.queryByText('Editor')).not.toBeInTheDocument();
    expect(
      screen.getByRole('heading', { level: 1, name: 'Newsletter' }),
    ).toBeInTheDocument();
    scope.isReady = true;
    rerender(
      <NewsletterScope>
        <p>Editor</p>
      </NewsletterScope>,
    );
    expect(
      screen.getByText('Pick a brand from the brand switcher.'),
    ).toBeVisible();
    expect(screen.queryByText('Editor')).not.toBeInTheDocument();
    expect(
      screen.getByRole('heading', { level: 1, name: 'Newsletter' }),
    ).toBeInTheDocument();
    scope.brandId = 'brand-1';
    rerender(
      <NewsletterScope>
        <p>Editor</p>
      </NewsletterScope>,
    );
    expect(screen.getByText('Editor')).toBeVisible();
  });
});
