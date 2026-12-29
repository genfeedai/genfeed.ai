import { getAppSignUpUrl } from '@data/app-links';
import { NO_MODEL_PRICES } from '@data/model-prices';
import {
  MARKUP_WORDING,
  SAMPLE_MODEL_PRICES,
} from '@data/model-prices.fixture';
import { EnvironmentService } from '@services/core/environment.service';
import { render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import FAQContent from './faq-content';
import { buildFaqJsonLd } from './faq-page-data';

vi.mock('@web-hooks/ui/use-marketing-entrance', () => ({
  useMarketingEntrance: () => ({ current: null }),
}));

vi.mock('@web-components/PageLayout', () => ({
  default: ({ children, title }: { children: ReactNode; title: ReactNode }) => (
    <main>
      <h1>{title}</h1>
      {children}
    </main>
  ),
}));

describe('FAQContent headings', () => {
  it('keeps the PageLayout title as the only H1', () => {
    render(<FAQContent prices={SAMPLE_MODEL_PRICES} />);

    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    expect(
      screen.getByRole('heading', {
        level: 2,
        name: 'Frequently asked questions',
      }),
    ).toBeInTheDocument();
  });
});

describe('FAQContent jump links', () => {
  it('jumps with fragment links, so the page needs no client JavaScript', () => {
    render(<FAQContent prices={SAMPLE_MODEL_PRICES} />);

    const general = screen.getByRole('link', { name: /^General/ });
    expect(general).toHaveAttribute('href', '#general');
    const target = document.getElementById('general');
    expect(target).toHaveClass('scroll-mt-28');
    expect(target).toHaveAttribute('tabindex', '-1');
  });
});

describe('FAQContent in another language', () => {
  afterEach(() => {
    Reflect.deleteProperty(EnvironmentService, 'isPreLaunch');
  });

  it('words the page in French and keeps the anchors', () => {
    render(<FAQContent locale="fr" prices={SAMPLE_MODEL_PRICES} />);

    expect(
      screen.getByRole('heading', { level: 2, name: 'Questions fréquentes' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /^Général/ })).toHaveAttribute(
      'href',
      '#general',
    );
    expect(document.getElementById('features-&-access')).toBeInTheDocument();
  });

  it('keeps the page in German and links its neighbours', () => {
    render(<FAQContent locale="de" prices={SAMPLE_MODEL_PRICES} />);

    expect(
      screen.getByRole('heading', {
        level: 2,
        name: 'Häufig gestellte Fragen',
      }),
    ).toBeInTheDocument();
    expect(
      screen
        .getAllByRole('link', { name: /Preise/ })
        .map((link) => link.getAttribute('href')),
    ).toContain('/pricing');
  });

  it.each([
    ['fr', 'Commencer'],
    ['de', 'Loslegen'],
    ['es', 'Empezar'],
  ] as const)(
    'offers sign-up in %s, even with the old pre-launch flag on',
    (locale, label) => {
      // The flag used to swap this button's words for "Book a call".
      Object.defineProperty(EnvironmentService, 'isPreLaunch', {
        configurable: true,
        value: true,
      });

      render(<FAQContent locale={locale} prices={SAMPLE_MODEL_PRICES} />);

      const links = screen.getAllByRole('link', { name: label });
      expect(links).toHaveLength(2);
      for (const link of links) {
        expect(link).toHaveAttribute('href', getAppSignUpUrl());
      }
    },
  );

  it.each([
    ['en', 'A FLUX.3 image is 11 to 19 credits'],
    ['de', 'Ein FLUX.3-Bild kostet 11 bis 19 Credits'],
    ['es', 'Una imagen FLUX.3 cuesta de 11 a 19 créditos'],
    ['fr', 'Une image FLUX.3 coûte de 11 à 19 crédits'],
  ] as const)(
    'quotes the output price in %s only when it has one',
    (locale, image) => {
      const { container, rerender } = render(
        <FAQContent locale={locale} prices={SAMPLE_MODEL_PRICES} />,
      );
      expect(container).toHaveTextContent(image);
      expect(container).not.toHaveTextContent(MARKUP_WORDING);
      const jsonLd = buildFaqJsonLd(locale, SAMPLE_MODEL_PRICES);
      expect(jsonLd).toContain(image);
      expect(jsonLd).not.toMatch(MARKUP_WORDING);

      rerender(<FAQContent locale={locale} prices={NO_MODEL_PRICES} />);
      expect(container).not.toHaveTextContent('FLUX.3');
      expect(buildFaqJsonLd(locale, NO_MODEL_PRICES)).not.toContain('FLUX.3');
    },
  );
});
