import { fireEvent, render, screen, within } from '@testing-library/react';
import type { ImgHTMLAttributes } from 'react';
import { describe, expect, it, vi } from 'vitest';
import HomeAsks from './_asks';
import HomeFaq from './_faq';
import HomeHero from './_hero';
import HomeMarket from './_market';
import HomePriceLine from './_price-line';
import HomePricing from './_pricing';
import HomeProduct from './_product';
import HomeProviders from './_providers';

vi.mock('next/image', () => ({
  default: ({
    fill: _fill,
    priority: _priority,
    unoptimized: _unoptimized,
    ...props
  }: ImgHTMLAttributes<HTMLImageElement> & {
    fill?: boolean;
    priority?: boolean;
    unoptimized?: boolean;
  }) => <span aria-label={props.alt ?? ''} role="img" />,
}));

vi.mock('@web-components/home/_hero-video', () => ({
  default: () => <div data-testid="home-hero-video" />,
}));

vi.mock('@web-components/home/_output-card', () => ({
  default: ({ asset }: { asset: { label?: string; title: string } }) => (
    <figure data-testid="home-hero-output-carousel-item">
      {asset.label} {asset.title}
    </figure>
  ),
}));

vi.mock('@services/core/environment.service', () => ({
  EnvironmentService: {
    apps: { app: 'https://app.genfeed.ai' },
    bookingUrl: 'https://example.com/book',
    mcpConnectHref: 'https://app.genfeed.ai/connectors',
  },
}));

describe('the home page in French', () => {
  it('opens with the tagline, in French, and keeps the sign-up path', () => {
    render(<HomeHero locale="fr" />);

    expect(
      screen.getByRole('heading', {
        level: 1,
        name: 'Votre studio de contenu, piloté par des agents',
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('link', { name: 'Commencer pour $5' }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Copier le prompt' }),
    ).toBeInTheDocument();
  });

  it('shows the rail cards with French captions', () => {
    render(<HomeHero locale="fr" />);

    expect(
      screen.getAllByTestId('home-hero-output-carousel-item')[0],
    ).toHaveTextContent('Images Visuels produit et campagne');
  });

  it('says what the first payment buys under the button and sends it to the French pricing page', () => {
    render(<HomePriceLine locale="fr" />);

    const line = screen.getByTestId('home-price-line');
    expect(line).toHaveTextContent('Payez $5, recevez $10 de crédits.');
    expect(
      within(line).getByRole('link', { name: 'Voir les tarifs' }),
    ).toHaveAttribute('href', '/fr/pricing');
  });

  it('asks in French and keeps each ask pointing at its audience page', () => {
    render(<HomeAsks locale="fr" />);

    expect(
      screen.getByRole('heading', {
        name: '“Fais-moi un diaporama TikTok sur ce produit”',
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('link', { name: 'Pour les créateurs' }),
    ).toHaveAttribute('href', '/use-cases/creators');
  });

  it('links to the pages that exist in French and not to those that do not', () => {
    render(<HomeFaq locale="fr" />);

    expect(
      screen.getByRole('link', { name: 'Lire toutes les réponses' }),
    ).toHaveAttribute('href', '/fr/faq');

    render(<HomeAsks locale="fr" />);
    expect(
      screen.getByRole('link', { name: 'Voir ce que fait l’agent' }),
    ).toHaveAttribute('href', '/fr/agent');

    render(<HomeProviders locale="fr" />);
    expect(
      screen.getByRole('link', { name: 'Voir tous les modèles' }),
    ).toHaveAttribute('href', '/models');
  });

  it('answers the questions in French', () => {
    render(<HomeFaq locale="fr" />);

    fireEvent.click(
      screen.getByRole('button', {
        name: 'Genfeed ne sert-il qu’à la vidéo ?',
      }),
    );

    expect(
      screen.getByText(/gère tout ce que vous publiez/i),
    ).toBeInTheDocument();
  });
});

describe('the home page in German and Spanish', () => {
  it('names the offers as the pricing page names them', () => {
    render(<HomePricing locale="de" />);

    expect(
      screen.getByRole('heading', { level: 2, name: 'Was es kostet' }),
    ).toBeInTheDocument();
    for (const label of [
      'Nutzungsbasiert',
      'Pro',
      'Scale',
      'Gemeinsam mit Ihnen',
    ]) {
      expect(screen.getByText(label)).toBeInTheDocument();
    }
    expect(
      screen.getByRole('link', { name: 'Alle Tarife ansehen' }),
    ).toHaveAttribute('href', '/de/pricing');
  });

  it('writes the plan prices in the language of the page', () => {
    render(<HomePricing locale="es" />);

    expect(screen.getByText('Pago por uso')).toBeInTheDocument();
    expect(screen.getByText('Hecho contigo')).toBeInTheDocument();
    expect(screen.getByText('$39/mes')).toBeInTheDocument();
    expect(
      screen.getByText('12 meses a $39, y después $49'),
    ).toBeInTheDocument();
    expect(screen.getByText('Desde $10')).toBeInTheDocument();
  });

  it('draws the campaign board with its words in German', () => {
    render(<HomeProduct locale="de" />);

    expect(
      screen.getByRole('heading', {
        level: 2,
        name: 'Ein Agent für alle Ihre Inhalte',
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByText('8 Entwürfe zur Prüfung bereit'),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('img', {
        name: 'Generierte Produktfotografie für eine Launch-Kampagne',
      }),
    ).toBeInTheDocument();
  });

  it('states the scan limits in Spanish', () => {
    render(<HomeMarket locale="es" />);

    expect(
      screen.getByText(/propios \(1 a la semana cada uno\)/),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/5 al día con Pro, 25 al día con Scale/),
    ).toBeInTheDocument();
  });
});
