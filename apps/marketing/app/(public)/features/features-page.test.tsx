import { render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import FeaturesPage from './features-page';

vi.mock('@web-components/PageLayout', () => ({
  default: ({
    children,
    description,
    locale = 'en',
  }: {
    children: ReactNode;
    description: string;
    locale?: string;
  }) => (
    <div data-layout-locale={locale}>
      <p>{description}</p>
      {children}
    </div>
  ),
}));

describe('FeaturesPage', () => {
  it('puts image and video generation in the agent flow', () => {
    render(<FeaturesPage />);

    expect(
      screen.getByText(
        /draft and schedule posts, make video and images, then publish/,
      ),
    ).toBeInTheDocument();
  });

  it('reads in French with links to the pages that exist in French', () => {
    render(<FeaturesPage locale="fr" />);

    expect(
      screen.getByText(/Briefez Genfeed depuis l’agent/),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('heading', {
        name: 'Travaillez là où vous travaillez déjà',
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('link', { name: 'Voir les offres' }),
    ).toHaveAttribute('href', '/fr/pricing');
    expect(
      screen.getByRole('link', { name: 'Voir les modèles disponibles' }),
    ).toHaveAttribute('href', '/models');
    expect(screen.queryByText('Keep exploring')).toBeNull();
  });

  it('gives the page layout its language so the footer matches', () => {
    const { container } = render(<FeaturesPage locale="de" />);

    expect(container.querySelector('[data-layout-locale="de"]')).not.toBeNull();
  });
});
