import { fireEvent, render, screen } from '@testing-library/react';
import { renderToString } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import LanguageSuggestion from './LanguageSuggestion';
import LanguageSwitcher from './LanguageSwitcher';
import PageLanguageSwitcher from './PageLanguageSwitcher';

const navigation = vi.hoisted(() => ({ pathname: '/pricing' }));

vi.mock('next/navigation', () => ({
  usePathname: () => navigation.pathname,
}));

vi.mock('next/link', () => ({
  default: ({
    children,
    href,
    ...props
  }: { children: React.ReactNode; href: string } & Record<string, unknown>) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

function setBrowserLanguages(languages: string[]) {
  vi.spyOn(window.navigator, 'languages', 'get').mockReturnValue(languages);
}

beforeEach(() => {
  navigation.pathname = '/pricing';
  setBrowserLanguages(['en-US']);
});

afterEach(() => {
  window.localStorage.clear();
  vi.restoreAllMocks();
});

const OPTIONS = [
  { href: '/pricing', label: 'English', locale: 'en' },
  { href: '/fr/pricing', label: 'Français', locale: 'fr' },
] as const;

async function openMenu() {
  fireEvent.keyDown(await screen.findByRole('button', { name: 'Language' }), {
    key: 'Enter',
  });
}

describe('LanguageSwitcher', () => {
  it('opens a list of links to each version of the page', async () => {
    render(
      <LanguageSwitcher ariaLabel="Language" current="en" options={OPTIONS} />,
    );

    await screen.findByRole('button', { name: 'Language' });
    expect(screen.queryByRole('menuitem', { name: 'Français' })).toBeNull();
    await openMenu();

    expect(screen.getByRole('menuitem', { name: 'Français' })).toHaveAttribute(
      'href',
      '/fr/pricing',
    );
    expect(screen.getByRole('menuitem', { name: 'English' })).toHaveAttribute(
      'aria-current',
      'true',
    );
  });

  it('closes on Escape', async () => {
    render(
      <LanguageSwitcher ariaLabel="Language" current="en" options={OPTIONS} />,
    );
    await openMenu();

    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' });

    expect(screen.queryByRole('menuitem', { name: 'Français' })).toBeNull();
  });

  it('tells the page which language was picked', async () => {
    const onSelect = vi.fn();
    render(
      <LanguageSwitcher
        ariaLabel="Language"
        current="en"
        onSelect={onSelect}
        options={OPTIONS}
      />,
    );
    await openMenu();

    fireEvent.click(screen.getByRole('menuitem', { name: 'Français' }));

    expect(onSelect).toHaveBeenCalledWith('fr');
  });

  it('lists the languages without a button in the inline form', () => {
    render(
      <LanguageSwitcher
        ariaLabel="Language"
        current="en"
        options={OPTIONS}
        variant="inline"
      />,
    );

    expect(screen.queryByRole('button')).toBeNull();
    expect(
      screen.getByRole('navigation', { name: 'Language' }),
    ).toContainElement(screen.getByRole('link', { name: 'Français' }));
  });

  it('shows nothing for a page that exists in one language', () => {
    const { container } = render(
      <LanguageSwitcher
        ariaLabel="Language"
        current="en"
        options={[OPTIONS[0]]}
      />,
    );

    expect(container).toBeEmptyDOMElement();
  });
});

describe('PageLanguageSwitcher', () => {
  it('offers the languages the English page exists in', () => {
    render(<PageLanguageSwitcher variant="inline" />);

    expect(
      screen.getAllByRole('link').map((link) => link.getAttribute('href')),
    ).toEqual(['/pricing', '/fr/pricing', '/de/pricing', '/es/pricing']);
  });

  it('links a translated page back to its English page and its siblings', () => {
    navigation.pathname = '/de/pricing';
    render(<PageLanguageSwitcher variant="inline" />);

    expect(
      screen.getAllByRole('link').map((link) => link.getAttribute('href')),
    ).toEqual(['/pricing', '/fr/pricing', '/de/pricing', '/es/pricing']);
    expect(screen.getByRole('link', { name: 'Deutsch' })).toHaveAttribute(
      'aria-current',
      'true',
    );
  });

  it('renders the same on the server, which sees the internal route', () => {
    navigation.pathname = '/fr/pricing';
    const inBrowser = renderToString(<PageLanguageSwitcher />);
    navigation.pathname = '/locales/fr/pricing';

    expect(inBrowser).toContain('FR');
    expect(renderToString(<PageLanguageSwitcher />)).toBe(inBrowser);
  });

  it('shows nothing on a page with no translation', () => {
    navigation.pathname = '/blog';
    const { container } = render(<PageLanguageSwitcher />);

    expect(container).toBeEmptyDOMElement();
  });
});

describe('LanguageSuggestion', () => {
  it('offers the page in the browser language, in that language', async () => {
    setBrowserLanguages(['fr-FR', 'en']);
    render(<LanguageSuggestion />);

    expect(
      await screen.findByText('Cette page est aussi disponible en français.'),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('link', { name: 'Voir en français' }),
    ).toHaveAttribute('href', '/fr/pricing');
  });

  it('stays quiet for a visitor who reads English first', () => {
    setBrowserLanguages(['en-GB', 'fr']);
    const { container } = render(<LanguageSuggestion />);

    expect(container).toBeEmptyDOMElement();
  });

  it('stays quiet on a page with no translation', () => {
    navigation.pathname = '/blog';
    setBrowserLanguages(['de']);
    const { container } = render(<LanguageSuggestion />);

    expect(container).toBeEmptyDOMElement();
  });

  it('stays quiet on a translated page', () => {
    navigation.pathname = '/fr/pricing';
    setBrowserLanguages(['de']);
    const { container } = render(<LanguageSuggestion />);

    expect(container).toBeEmptyDOMElement();
  });

  it('does not offer again after a visitor dismisses it', async () => {
    setBrowserLanguages(['es']);
    const first = render(<LanguageSuggestion />);

    fireEvent.click(await screen.findByRole('button', { name: 'Cerrar' }));
    expect(first.container).toBeEmptyDOMElement();
    first.unmount();

    const second = render(<LanguageSuggestion />);
    expect(second.container).toBeEmptyDOMElement();
  });

  it('does not offer again after a visitor follows it', async () => {
    setBrowserLanguages(['de']);
    const first = render(<LanguageSuggestion />);

    fireEvent.click(
      await screen.findByRole('link', { name: 'Auf Deutsch ansehen' }),
    );
    first.unmount();

    const second = render(<LanguageSuggestion />);
    expect(second.container).toBeEmptyDOMElement();
  });
});
