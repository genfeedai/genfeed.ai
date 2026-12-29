// @vitest-environment jsdom
import { render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@app-i18n/AppPageIntlProvider', () => ({
  default: ({ children }: { children: ReactNode }) => <>{children}</>,
}));
vi.mock(
  '@app/(protected)/[orgSlug]/[brandSlug]/settings/agent/agent-brand-gate',
  () => ({
    default: ({ children }: { children: ReactNode }) => (
      <section aria-label="Agent gate">{children}</section>
    ),
  }),
);
vi.mock(
  '@app/(protected)/[orgSlug]/[brandSlug]/settings/agent/agent-defaults',
  () => ({
    default: () => <p>Agent defaults</p>,
  }),
);
vi.mock(
  '@app/(protected)/[orgSlug]/[brandSlug]/settings/agent/context/content',
  () => ({ default: () => <p>Agent context</p> }),
);
vi.mock(
  '@app/(protected)/[orgSlug]/[brandSlug]/settings/agent/learning/content',
  () => ({ default: () => <p>Agent learning</p> }),
);
vi.mock(
  '@app/(protected)/[orgSlug]/[brandSlug]/settings/agent/receipts/content',
  () => ({ default: () => <p>Agent receipts</p> }),
);
vi.mock(
  '@app/(protected)/[orgSlug]/[brandSlug]/settings/brand-kit/content',
  () => ({ default: () => <p>Brand Kit</p> }),
);
vi.mock(
  '@app/(protected)/[orgSlug]/[brandSlug]/settings/brand-kit/rules/content',
  () => ({ default: () => <p>Content rules</p> }),
);
vi.mock(
  '@app/(protected)/[orgSlug]/[brandSlug]/settings/brand-kit/setup/content',
  () => ({ default: () => <p>Brand Kit setup</p> }),
);

import BrandSettingsPages from './BrandSettingsPages';

describe('BrandSettingsPages', () => {
  it.each([
    [undefined, 'Agent defaults'],
    ['context', 'Agent context'],
    ['learning', 'Agent learning'],
    ['receipts', 'Agent receipts'],
  ])(
    'shows the agent page for %s, once its brand is known',
    async (subpage, text) => {
      render(<BrandSettingsPages page="agent" subpage={subpage} />);

      expect(await screen.findByText(text)).toBeInTheDocument();
      expect(
        screen.getByRole('region', { name: 'Agent gate' }),
      ).toContainElement(screen.getByText(text));
    },
  );

  it.each([
    [undefined, 'Brand Kit'],
    ['setup', 'Brand Kit setup'],
  ])('shows the Brand Kit page for %s', async (subpage, text) => {
    render(<BrandSettingsPages page="brand-kit" subpage={subpage} />);

    expect(await screen.findByText(text)).toBeInTheDocument();
  });

  it('shows the content rules on a page of their own', async () => {
    render(<BrandSettingsPages page="content-rules" />);

    expect(await screen.findByText('Content rules')).toBeInTheDocument();
  });
});
