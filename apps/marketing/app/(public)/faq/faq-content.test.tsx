import { getAppSignUpUrl } from '@data/app-links';
import { EnvironmentService } from '@services/core/environment.service';
import { render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import FAQContent from './faq-content';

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
    render(<FAQContent />);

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
    render(<FAQContent />);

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
    render(<FAQContent locale="fr" />);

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
    render(<FAQContent locale="de" />);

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

      render(<FAQContent locale={locale} />);

      const links = screen.getAllByRole('link', { name: label });
      expect(links).toHaveLength(2);
      for (const link of links) {
        expect(link).toHaveAttribute('href', getAppSignUpUrl());
      }
    },
  );
});
