// biome-ignore assist/source/organizeImports: External packages precede project aliases.
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import WebsiteTopbar from '@web-components/shell/topbars/WebsiteTopbar';
import { getChromeCopy } from '@website-src/i18n/copy/chrome';
import { MarketingLocaleProvider } from '@website-src/i18n/locale-context';

vi.mock(
  '@web-hooks/auth/use-deferred-is-signed-in/use-deferred-is-signed-in',
  () => ({ useDeferredIsSignedIn: () => false }),
);

vi.mock('@genfeedai/services/core/environment.service', () => ({
  EnvironmentService: {
    apps: {
      app: 'https://app.genfeed.ai',
    },
  },
}));

vi.mock('next/navigation', () => ({
  usePathname: () => '/',
}));

vi.mock('next/link', () => ({
  default: ({
    children,
    href,
    ...props
  }: {
    children: React.ReactNode;
    href: string;
  }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

describe('WebsiteTopbar', () => {
  it('has one creation action, sign up, never a demo', () => {
    render(<WebsiteTopbar />);

    // A plain link beside the menu button below lg, the button from lg.
    const start = screen.getAllByRole('link', { name: 'Start for $5' });
    expect(start).toHaveLength(2);
    for (const link of start) {
      expect(link).toHaveAttribute('href', 'https://app.genfeed.ai/sign-up');
    }
    expect(
      screen.queryByRole('button', { name: /connect agent/i }),
    ).not.toBeInTheDocument();
    expect(screen.queryByText(/book a demo/i)).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Pricing' })).toHaveAttribute(
      'href',
      '/pricing',
    );
    // Free tools, the blog, Docs and the changelog live in the footer: the bar
    // sells the product, it is not the site index.
    expect(
      screen.queryByRole('link', { name: 'Free tools' }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('link', { name: 'Blog' }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('link', { name: 'Docs' }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('link', { name: /changelog/i }),
    ).not.toBeInTheDocument();
  });

  it('leads with the agent, then the audience, what it is and how to buy it', () => {
    render(<WebsiteTopbar />);

    // Scoped to the desktop nav: the mobile menu toggle also reports
    // `aria-expanded`, but it is not one of the bar's menus.
    const menus = within(screen.getByRole('navigation'))
      .getAllByRole('button', { expanded: false })
      .map((trigger) => trigger.textContent?.trim());

    expect(menus).toEqual(['Agents', 'Use cases', 'Product', 'Solutions']);
  });

  it('adds Presets to the Product menu only once a preset has a page', () => {
    const openProductMenu = () =>
      fireEvent.click(
        within(screen.getByRole('navigation')).getByRole('button', {
          name: 'Product',
        }),
      );

    const { unmount } = render(<WebsiteTopbar />);
    openProductMenu();
    expect(screen.queryByRole('link', { name: /Presets/ })).toBeNull();
    unmount();

    render(<WebsiteTopbar hasPresets />);
    openProductMenu();
    expect(screen.getByRole('link', { name: /Presets/ })).toHaveAttribute(
      'href',
      '/presets',
    );
  });

  it('puts the agents first, with a page for each client and the MCP server', () => {
    render(<WebsiteTopbar />);

    fireEvent.mouseEnter(screen.getByRole('button', { name: /^agents/i }));

    for (const group of ['Connect an agent', 'Build on it']) {
      expect(screen.getByText(group)).toBeInTheDocument();
    }

    for (const [label, href] of [
      ['Claude', '/claude'],
      ['ChatGPT', '/chatgpt'],
      ['Codex', '/codex'],
      ['Cursor', '/cursor'],
      ['All agents', '/agent'],
      ['Developers', '/developers'],
      ['MCP server', '/mcp'],
      ['Agent skills', '/skills'],
      ['See every way to connect', '/agent'],
    ]) {
      expect(
        screen.getByRole('link', { name: new RegExp(`^${label}`, 'i') }),
      ).toHaveAttribute('href', href);
    }
  });

  it('shows each agent its own mark and every other row a picture, not an icon', () => {
    render(<WebsiteTopbar />);

    fireEvent.mouseEnter(screen.getByRole('button', { name: /^agents/i }));

    const imageOf = (name: RegExp) =>
      screen.getByRole('link', { name }).querySelector('img');

    expect(imageOf(/^Claude/)).toHaveAttribute(
      'src',
      'https://cdn.genfeed.ai/assets/branding/agent-logos/claude.svg',
    );
    expect(imageOf(/^Codex/)).toHaveAttribute(
      'src',
      'https://cdn.genfeed.ai/assets/branding/agent-logos/openai.svg',
    );
    expect(imageOf(/^MCP server/)?.getAttribute('src')).toMatch(
      /\/assets\/site\/menu\/mcpServer\.webp$/,
    );
    expect(
      screen.getByRole('link', { name: /^MCP server/ }).querySelector('svg'),
    ).toBeNull();
  });

  it('gives every product row a picture named after its key', () => {
    render(<WebsiteTopbar />);
    fireEvent.mouseEnter(screen.getByRole('button', { name: /product/i }));

    for (const [label, key] of [
      ['Publishing', 'publishing'],
      ['Analytics', 'analytics'],
      ['Library', 'library'],
      ['Desktop', 'desktop'],
      ['Editor', 'editor'],
    ]) {
      expect(
        screen
          .getByRole('link', { name: new RegExp(`^${label}`) })
          .querySelector('img')
          ?.getAttribute('src'),
      ).toMatch(new RegExp(`/assets/site/menu/${key}\\.webp$`));
    }
  });

  it('groups delivery shapes under solutions', () => {
    render(<WebsiteTopbar />);

    fireEvent.mouseEnter(screen.getByRole('button', { name: /solutions/i }));

    for (const group of ['Self-serve', 'Automated', 'Managed']) {
      expect(screen.getByText(group)).toBeInTheDocument();
    }

    for (const [label, href] of [
      ['Teams', '/cloud'],
      ['Hire agents', '/hire-agents'],
      ['Done with you', '/done-with-you'],
    ]) {
      expect(
        screen.getByRole('link', { name: new RegExp(label, 'i') }),
      ).toHaveAttribute('href', href);
    }
  });

  it('lists audiences under use cases without leaking the self-host story', () => {
    render(<WebsiteTopbar />);

    fireEvent.mouseEnter(screen.getByRole('button', { name: /use cases/i }));

    for (const group of ['Solo', 'Teams', 'Commerce']) {
      expect(screen.getByText(group)).toBeInTheDocument();
    }

    for (const [label, href] of [
      ['Creators', '/use-cases/creators'],
      ['Founders', '/use-cases/founders'],
      ['AI Influencers', '/use-cases/ai-influencers'],
      ['Agencies', '/use-cases/agencies'],
      ['Marketers', '/use-cases/marketers'],
      ['E-Commerce', '/use-cases/ecommerce'],
      ['Browse all use cases', '/use-cases'],
    ]) {
      expect(
        screen.getByRole('link', { name: new RegExp(label, 'i') }),
      ).toHaveAttribute('href', href);
    }

    expect(
      screen.queryByRole('link', { name: /self-host|open source/i }),
    ).not.toBeInTheDocument();
  });

  it('exposes every app product, models and the features page', () => {
    render(<WebsiteTopbar />);

    fireEvent.mouseEnter(screen.getByRole('button', { name: /product/i }));

    expect(screen.getByRole('button', { name: /product/i })).toHaveAttribute(
      'aria-expanded',
      'true',
    );
    for (const group of ['Create', 'Publish & measure', 'Operate']) {
      expect(screen.getByText(group)).toBeInTheDocument();
    }

    for (const [destination, href] of [
      ['Playground', '/products/playground'],
      ['Storyboard', '/products/storyboard'],
      ['Clipper', '/products/clipper'],
      ['Motion', '/products/motion'],
      ['Turbo', '/products/turbo'],
      ['Editor', '/products/editor'],
      ['Publishing', '/products/publishing'],
      ['Analytics', '/products/analytics'],
      ['Discovery', '/products/discovery'],
      ['Messages', '/products/messages'],
      ['Agent', '/products/agent'],
      ['Automation', '/products/automation'],
      ['Library', '/products/library'],
      ['Models', '/models'],
      ['Features', '/features'],
      ['Browse all products', '/products'],
    ]) {
      expect(
        screen.getByRole('link', { name: new RegExp(`^${destination}`, 'i') }),
      ).toHaveAttribute('href', href);
    }
  });

  it('lists the dashboard apps before the creative ones', () => {
    render(<WebsiteTopbar />);

    fireEvent.mouseEnter(screen.getByRole('button', { name: /product/i }));

    const hrefs = screen
      .getAllByRole('link')
      .map((link) => link.getAttribute('href'));

    expect(hrefs.indexOf('/products/publishing')).toBeLessThan(
      hrefs.indexOf('/products/playground'),
    );
    expect(hrefs.indexOf('/products/library')).toBeLessThan(
      hrefs.indexOf('/products/playground'),
    );
  });

  it('opens the product menu inside the topbar instead of as a second bar', () => {
    render(<WebsiteTopbar />);

    fireEvent.mouseEnter(screen.getByRole('button', { name: /product/i }));

    const header = document.querySelector('header');
    const playground = screen.getByRole('link', { name: /playground/i });

    expect(header).toContainElement(playground);
  });

  it('offers the languages the page exists in', async () => {
    render(<WebsiteTopbar />);

    fireEvent.keyDown(await screen.findByRole('button', { name: 'Language' }), {
      key: 'Enter',
    });

    expect(
      screen
        .getAllByRole('menuitem', { hidden: true })
        .filter((link) => link.getAttribute('hreflang') !== null)
        .map((link) => link.getAttribute('href')),
    ).toEqual(['/', '/fr', '/de', '/es']);
  });

  it('points a French top bar at the pages that exist in French', () => {
    render(
      <MarketingLocaleProvider chrome={getChromeCopy('fr')} locale="fr">
        <WebsiteTopbar />
      </MarketingLocaleProvider>,
    );

    const hrefs = screen
      .getAllByRole('link', { hidden: true })
      .map((link) => link.getAttribute('href'));

    expect(hrefs).toContain('/fr');
    expect(hrefs).toContain('/fr/pricing');
    expect(hrefs).not.toContain('/pricing');
  });

  it('does not expose a marketing-site appearance control', () => {
    render(<WebsiteTopbar />);

    expect(
      screen.queryByRole('button', { name: /Appearance/i }),
    ).not.toBeInTheDocument();
  });

  describe('hero call to action', () => {
    type ObserverCallback = (
      entries: { isIntersecting: boolean; target: Element }[],
    ) => void;
    let notify: ObserverCallback = () => {};

    afterEach(() => {
      vi.unstubAllGlobals();
      document.body.innerHTML = '';
    });

    function getCtaGroup(): HTMLElement {
      return screen.getByTestId('topbar-actions');
    }

    it('holds the bar CTA back while the hero CTA is on screen, then reveals it on scroll', () => {
      vi.stubGlobal(
        'IntersectionObserver',
        class {
          constructor(callback: ObserverCallback) {
            notify = callback;
          }
          observe = vi.fn();
          disconnect = vi.fn();
        },
      );
      document.body.innerHTML = '<div data-hero-cta></div>';
      const hero = document.querySelector('[data-hero-cta]') as Element;

      render(<WebsiteTopbar />);
      expect(getCtaGroup().className).toContain('invisible');

      act(() => notify([{ isIntersecting: false, target: hero }]));
      expect(getCtaGroup().className).not.toContain('invisible');

      act(() => notify([{ isIntersecting: true, target: hero }]));
      expect(getCtaGroup().className).toContain('invisible');
    });

    it('reveals Log in together with the other bar actions, never alone', () => {
      vi.stubGlobal(
        'IntersectionObserver',
        class {
          constructor(callback: ObserverCallback) {
            notify = callback;
          }
          observe = vi.fn();
          disconnect = vi.fn();
        },
      );
      document.body.innerHTML = '<div data-hero-cta></div>';
      const hero = document.querySelector('[data-hero-cta]') as Element;

      render(<WebsiteTopbar />);
      const logIn = screen.getByRole('link', { name: /^log in$/i });
      expect(getCtaGroup()).toContainElement(logIn);
      expect(getCtaGroup().className).toContain('invisible');

      act(() => notify([{ isIntersecting: false, target: hero }]));
      expect(getCtaGroup().className).not.toContain('invisible');
    });

    it('keeps the bar CTA on pages without a hero CTA', () => {
      render(<WebsiteTopbar />);

      expect(getCtaGroup().className).not.toContain('invisible');
    });
  });
});
