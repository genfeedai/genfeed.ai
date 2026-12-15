import '@testing-library/jest-dom/vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import TopbarPublic from '@web-components/topbars/public/TopbarPublic';
import { renderToString } from 'react-dom/server';
import { describe, expect, it, onTestFinished, vi } from 'vitest';

const navigation = vi.hoisted(() => ({ pathname: '/' }));

vi.mock('next/navigation', () => ({
  usePathname: () => navigation.pathname,
}));

vi.mock('@ui/topbars/logo/TopbarLogo', () => ({
  default: () => <span>Genfeed</span>,
}));

const DROPDOWNS = [
  {
    footer: {
      description: 'Every audience.',
      href: '/use-cases',
      label: 'Browse all use cases',
    },
    items: [{ href: '/use-cases/creators', label: 'Creators' }],
    label: 'Use Cases',
  },
];

const NAV_LINKS = [
  { href: '/pricing', label: 'Pricing' },
  { href: '/community/articles', label: 'Blog' },
];

function renderTopbar() {
  render(
    <TopbarPublic
      dropdowns={DROPDOWNS}
      mobileActions={<a href="/login">Log in</a>}
      navLinks={NAV_LINKS}
      rightContent={<a href="/sign-up">Start creating</a>}
    />,
  );

  return screen.getByRole('button', { name: 'Open menu' });
}

function getMobileMenu(): HTMLElement {
  const menu = document.getElementById('topbar-public-mobile-menu');
  if (!menu) {
    throw new Error('mobile menu is not open');
  }
  return menu;
}

describe('TopbarPublic mobile menu', () => {
  it('announces its state and the panel it controls', () => {
    const toggle = renderTopbar();

    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(toggle).toHaveAttribute(
      'aria-controls',
      'topbar-public-mobile-menu',
    );

    fireEvent.click(toggle);

    expect(
      screen.getByRole('button', { name: 'Close menu', expanded: true }),
    ).toBeInTheDocument();
  });

  it('puts Pricing and the account action in the first row, then the group columns', () => {
    fireEvent.click(renderTopbar());

    const links = within(getMobileMenu())
      .getAllByRole('link')
      .map((link) => link.textContent);

    expect(links).toEqual(['Pricing', 'Blog', 'Log in', 'Creators', 'See all']);
  });

  it('sits under the header so the header CTA stays reachable', () => {
    fireEvent.click(renderTopbar());

    const layer = getMobileMenu().parentElement;
    expect(layer).toHaveClass('z-40');
    expect(screen.getByRole('banner')).toHaveClass('z-50');
  });

  it('starts the panel flush under the header, with nothing in flow above it', () => {
    fireEvent.click(renderTopbar());

    // The scrim button is absolutely positioned. If it keeps the Button's
    // default wrapper, that wrapper sits in flow and pushes the panel down by a
    // line box, leaving a strip of page between the bar and the menu.
    const layer = getMobileMenu().parentElement as HTMLElement;
    const scrim = within(layer).getByRole('button', { name: 'Close menu' });
    expect(scrim.parentElement).toBe(layer);
  });

  it('closes on Escape and returns focus to the menu button', () => {
    const toggle = renderTopbar();
    fireEvent.click(toggle);

    fireEvent.keyDown(document, { key: 'Escape' });

    expect(
      document.getElementById('topbar-public-mobile-menu'),
    ).not.toBeInTheDocument();
    expect(toggle).toHaveFocus();
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
  });
});

describe('TopbarPublic scroll surface', () => {
  function scrollTo(y: number) {
    Object.defineProperty(window, 'scrollY', { configurable: true, value: y });
    fireEvent.scroll(window);
  }

  it('ramps the glass in, then stops restyling once it is fully in', () => {
    renderTopbar();
    const header = screen.getByRole('banner');

    scrollTo(80);
    expect(header.style.getPropertyValue('--topbar-surface')).toBe('0.500');
    expect(header.style.backdropFilter).toBe('blur(12.0px)');

    scrollTo(400);
    expect(header.style.getPropertyValue('--topbar-surface')).toBe('1.000');

    const setProperty = vi.spyOn(header.style, 'setProperty');
    scrollTo(800);
    scrollTo(1200);
    expect(setProperty).not.toHaveBeenCalled();

    scrollTo(0);
    expect(header.style.getPropertyValue('--topbar-surface')).toBe('0.000');
    Object.defineProperty(window, 'scrollY', { configurable: true, value: 0 });
  });
});

describe('TopbarPublic on a translated page', () => {
  it('renders the same bar on the server and in the browser', () => {
    onTestFinished(() => {
      navigation.pathname = '/';
    });
    const renderAt = (pathname: string): string => {
      navigation.pathname = pathname;
      return renderToString(
        <TopbarPublic navLinks={[{ href: '/fr/pricing', label: 'Tarifs' }]} />,
      );
    };

    // Prerendering sees the internal address; the browser sees the public one.
    expect(renderAt('/locales/fr/pricing')).toBe(renderAt('/fr/pricing'));
    expect(renderAt('/fr/pricing')).not.toBe(renderAt('/fr'));
  });
});
