// biome-ignore assist/source/organizeImports: External packages precede project aliases.
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import HomeContent from '@public/(home)/home-content';

vi.mock('@web-components/home/_hero', () => ({
  default: () => <section data-testid="home-hero">Hero</section>,
}));

vi.mock('@web-components/home/_agents', () => ({
  default: () => <section data-testid="home-agents">Agents</section>,
}));

vi.mock('@web-components/home/_how', () => ({
  default: () => <section data-testid="home-how">How</section>,
}));

vi.mock('@web-components/home/_product', () => ({
  default: () => <section data-testid="home-product">Product</section>,
}));

vi.mock('@web-components/home/_providers', () => ({
  default: () => <section data-testid="home-providers">Providers</section>,
}));

vi.mock('@web-components/home/_asks', () => ({
  default: () => <section data-testid="home-asks">Asks</section>,
}));

vi.mock('@web-components/home/_loop', () => ({
  default: () => <section data-testid="home-loop">Loop</section>,
}));

vi.mock('@web-components/home/_market', () => ({
  default: () => <section data-testid="home-market">Market</section>,
}));

vi.mock('@web-components/home/_pricing', () => ({
  default: () => <section data-testid="home-pricing">Pricing</section>,
}));

vi.mock('@web-components/home/_faq', () => ({
  default: () => <section data-testid="home-faq">FAQ</section>,
}));

vi.mock('@web-components/home/_cta', () => ({
  default: () => <section data-testid="home-cta">CTA</section>,
}));

vi.mock('@web-components/home/_footer', () => ({
  default: () => <footer>Footer</footer>,
}));

describe('HomeContent', () => {
  it('opens the default page with the campaign alone before the market', () => {
    render(<HomeContent />);
    const reveal = screen.getByTestId('home-reveal');
    expect(screen.queryByTestId('home-hero')).not.toBeInTheDocument();
    expect(reveal.firstElementChild).toBe(screen.getByTestId('home-product'));
    expect(reveal.children[1]).toBe(screen.getByTestId('home-market'));
    expect(reveal).toContainElement(screen.getByTestId('home-cta'));
  });

  it.each(['en', 'fr', 'de', 'es'] as const)(
    'orders the opening, examples, real posts and closing sections for %s',
    (locale) => {
      render(
        <HomeContent
          locale={locale}
          proof={<section data-testid="home-proof">Proof</section>}
        />,
      );
      const sections = Array.from(screen.getByTestId('home-reveal').children);
      expect(sections).toEqual([
        ...(locale === 'en' ? [] : [screen.getByTestId('home-hero')]),
        screen.getByTestId('home-product'),
        screen.getByTestId('home-market'),
        screen.getByTestId('home-loop'),
        screen.getByTestId('home-agents'),
        screen.getByTestId('home-how'),
        screen.getByTestId('home-asks'),
        screen.getByTestId('home-proof'),
        screen.getByTestId('home-providers'),
        screen.getByTestId('home-pricing'),
        screen.getByTestId('home-faq'),
        screen.getByTestId('home-cta'),
        screen.getByRole('contentinfo'),
      ]);
    },
  );

  it('keeps the newsletter in the footer, not as a page section', () => {
    render(<HomeContent />);

    expect(screen.queryByTestId('home-newsletter')).not.toBeInTheDocument();
    expect(screen.queryByText(/newsletter/i)).not.toBeInTheDocument();
  });

  it('carries no proof section built on a single post', () => {
    render(<HomeContent />);

    expect(screen.queryByTestId('home-winners')).not.toBeInTheDocument();
  });

  it('drops the sections that moved to pricing', () => {
    render(<HomeContent />);

    expect(screen.queryByText(/audiences/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/credits/i)).not.toBeInTheDocument();
  });
});
