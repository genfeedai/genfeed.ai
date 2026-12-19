// @vitest-environment jsdom

import '@testing-library/jest-dom/vitest';
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import CreatorSupportPage from './page';

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');

  return { useTranslations: translateFromCatalog };
});

vi.mock('./creator-article-unlock-card', () => ({
  default: () => <div>Unlock card</div>,
}));
vi.mock('./creator-subscription-card', () => ({
  default: () => <div>Subscription card</div>,
}));
vi.mock('./creator-tip-flow', () => ({
  default: () => <div>Tip card</div>,
}));

describe('CreatorSupportPage', () => {
  it('names the page and keeps the cards inside the page container', () => {
    render(<CreatorSupportPage />);

    expect(
      screen.getByRole('heading', { level: 1, name: 'Support a creator' }),
    ).toBeInTheDocument();
    const container = screen.getByTestId('container');
    for (const card of ['Unlock card', 'Subscription card', 'Tip card']) {
      expect(container).toContainElement(screen.getByText(card));
    }
  });
});
