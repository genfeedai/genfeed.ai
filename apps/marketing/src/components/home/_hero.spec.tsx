import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import {
  HOME_HERO_VIDEO,
  HOME_OUTPUT_CAROUSEL_ASSETS,
} from '@web-components/home/_assets';
import {
  deriveWebsiteEventsFromCta,
  WEBSITE_ANALYTICS_EVENTS,
} from '@website-src/analytics/analytics-events';
import type { ImgHTMLAttributes } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import HomeHero from './_hero';

const copyToClipboard = vi.hoisted(() => vi.fn());

vi.mock('@genfeedai/services/core/clipboard.service', () => ({
  ClipboardService: { getInstance: () => ({ copyToClipboard }) },
}));

vi.mock('next/image', () => ({
  default: ({
    fill: _fill,
    priority,
    ...props
  }: ImgHTMLAttributes<HTMLImageElement> & {
    fill?: boolean;
    priority?: boolean;
  }) => (
    <span
      aria-label={props.alt ?? ''}
      data-priority={priority ? 'true' : 'false'}
      data-src={typeof props.src === 'string' ? props.src : undefined}
      role="img"
    />
  ),
}));

vi.mock('@web-components/home/_hero-video', () => ({
  default: ({ posterSrc }: { posterSrc: string }) => (
    <div data-poster={posterSrc} data-testid="home-hero-video" />
  ),
}));

vi.mock('@web-components/home/_output-card', () => ({
  default: ({
    asset,
    isPreloaded,
  }: {
    asset: { poster: string; title: string };
    isPreloaded: boolean;
  }) => (
    <figure
      data-poster={asset.poster}
      data-preloaded={isPreloaded ? 'true' : 'false'}
      data-testid="home-hero-output-carousel-item"
    >
      {asset.title}
    </figure>
  ),
}));

vi.mock('@services/core/environment.service', () => ({
  EnvironmentService: {
    apps: {
      app: 'https://app.genfeed.ai',
    },
    bookingUrl: 'https://example.com/book',
    mcpConnectHref: 'https://app.genfeed.ai/connectors',
  },
}));

/**
 * The marquee renders every card twice so the row can loop without a visible
 * restart. Only the first copy is content; the second is decorative and hidden
 * from assistive technology, so assertions about *what the page says* have to
 * ignore it.
 */
function announcedCards(): HTMLElement[] {
  return screen
    .getAllByTestId('home-hero-output-carousel-item')
    .filter((card) => !card.closest('[aria-hidden="true"]'));
}

describe('HomeHero', () => {
  it('leads with generated output, sign-up first and the agent prompt second', () => {
    render(<HomeHero />);

    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    const heading = screen.getByRole('heading', {
      level: 1,
      name: /your content studio, run by agents/i,
    });
    expect(heading).toBeInTheDocument();
    expect(
      screen.getByText(
        /agents research trends, create video, images, posts and articles on your brand, publish to your channels and track what works\./i,
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText(/— on brand —/)).not.toBeInTheDocument();
    const actions = screen.getByTestId('home-hero-actions');
    expect(
      [...actions.querySelectorAll('button, a')].map((link) =>
        link.textContent?.trim(),
      ),
    ).toEqual(['Start for $5', 'Copy Prompt', 'See pricing']);

    const carousel = screen.getByTestId('home-hero-output-carousel');

    expect(
      actions.compareDocumentPosition(carousel) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it('names the agents once each and links every one to its page', () => {
    render(<HomeHero />);

    const row = screen.getByTestId('home-hero-agents');
    const links = within(row).getAllByRole('link');

    expect(links.map((link) => link.textContent?.trim())).toEqual([
      'Claude',
      'ChatGPT',
      'Cursor',
      'Gemini CLI',
      'Hermes',
      'OpenClaw',
      'Grok',
      'Meta Muse',
    ]);
    expect(links[0]).toHaveAttribute('href', '/claude');
    expect(links[1]).toHaveAttribute('href', '/chatgpt');
    expect(within(row).queryByText('Codex')).not.toBeInTheDocument();
  });

  it('keeps the headline whole for assistive technology while the agent rotates', () => {
    render(<HomeHero />);

    const heading = screen.getByRole('heading', { level: 1 });

    expect(heading).toHaveAccessibleName('Your content studio, run by agents');
    expect(heading.querySelector('[aria-hidden="true"]')).toHaveTextContent(
      /^Your content studio, run by/,
    );
  });

  it('drops the eyebrow that told visitors whose site they were on', () => {
    render(<HomeHero />);

    expect(screen.queryByText(/made with genfeed/i)).not.toBeInTheDocument();
  });

  it('states the mechanism instead of an adjective', () => {
    render(<HomeHero />);

    expect(
      screen.queryByText(/generate, review, schedule, publish\./i),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByText(/platform-native content out/i),
    ).not.toBeInTheDocument();
  });

  it('plays a generated clip behind the headline', () => {
    render(<HomeHero />);

    expect(screen.getByTestId('home-hero-video')).toHaveAttribute(
      'data-poster',
      HOME_HERO_VIDEO.poster,
    );
  });

  it('preloads only the first card of the announced row', () => {
    render(<HomeHero />);

    const preloaded = announcedCards().filter(
      (card) => card.getAttribute('data-preloaded') === 'true',
    );

    expect(preloaded).toHaveLength(1);
    expect(preloaded[0]).toHaveAttribute(
      'data-poster',
      HOME_OUTPUT_CAROUSEL_ASSETS[0]?.poster,
    );
  });

  it('never shows fabricated studio metrics', () => {
    render(<HomeHero />);

    expect(
      screen.queryByText(/sample studio readout/i),
    ).not.toBeInTheDocument();
    expect(screen.queryByText(/31% hook rate/i)).not.toBeInTheDocument();
  });

  it('keeps sign-up the one link out, with the first payment in the label', () => {
    render(<HomeHero />);
    expect(
      screen.queryByRole('button', { name: /connect agent/i }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Start for $5' })).toHaveAttribute(
      'href',
      'https://app.genfeed.ai/sign-up',
    );
  });

  it('says what the first payment buys under the button and links to pricing', () => {
    render(<HomeHero />);

    const actions = screen.getByTestId('home-hero-actions');
    const price = within(actions).getByTestId('home-price-line');

    expect(price).toHaveTextContent('Pay $5, get $10 worth of credits.');
    expect(price).not.toHaveTextContent(/plans/i);
    expect(
      within(price).getByRole('link', { name: 'See pricing' }),
    ).toHaveAttribute('href', '/pricing');
  });

  it('names the category in the headline, with no eyebrow above it', () => {
    render(<HomeHero />);

    expect(screen.queryByTestId('home-hero-eyebrow')).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(
      'Your content studio, run by agents',
    );
  });

  it('sells: no open-source pitch and no card claims', () => {
    render(<HomeHero />);

    expect(screen.queryByText(/open.source/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/no card|credit card/i)).not.toBeInTheDocument();
  });

  it('never offers a sales demo', () => {
    render(<HomeHero />);

    expect(screen.queryByText(/demo/i)).not.toBeInTheDocument();
  });

  it('tracks the signup CTA', () => {
    const listener = vi.fn();
    window.addEventListener('genfeed:marketing:button-click', listener);
    render(<HomeHero />);
    fireEvent.click(screen.getByRole('link', { name: 'Start for $5' }));
    expect(listener).toHaveBeenCalledOnce();
    expect(listener).toHaveBeenCalledWith(
      expect.objectContaining({
        detail: {
          trackingData: { action: 'start_signup' },
          trackingName: 'home_hero_click',
        },
      }),
    );
    window.removeEventListener('genfeed:marketing:button-click', listener);
  });

  describe('Copy Prompt', () => {
    const listener = vi.fn();

    afterEach(() => {
      window.removeEventListener('genfeed:marketing:button-click', listener);
      listener.mockReset();
      copyToClipboard.mockReset();
    });

    it('copies a prompt that connects Genfeed and counts the copy', async () => {
      copyToClipboard.mockResolvedValue(true);
      window.addEventListener('genfeed:marketing:button-click', listener);
      render(<HomeHero />);

      fireEvent.click(screen.getByRole('button', { name: 'Copy Prompt' }));

      expect(
        await screen.findByRole('button', { name: 'Copied' }),
      ).toBeInTheDocument();
      expect(copyToClipboard.mock.calls[0]?.[0]).toContain(
        'Genfeed MCP server URL: https://mcp.genfeed.ai/mcp\n',
      );
      expect(listener).toHaveBeenCalledOnce();
      const [{ detail }] = listener.mock.calls[0] as [CustomEvent];
      expect(detail.trackingName).toBe('home_hero_copy_prompt');
      expect(deriveWebsiteEventsFromCta(detail.trackingData)).toContain(
        WEBSITE_ANALYTICS_EVENTS.CONNECT_AGENT,
      );
    });

    it('does not count a copy the browser refused', async () => {
      copyToClipboard.mockResolvedValue(false);
      window.addEventListener('genfeed:marketing:button-click', listener);
      render(<HomeHero />);

      fireEvent.click(screen.getByRole('button', { name: 'Copy Prompt' }));

      await waitFor(() => expect(copyToClipboard).toHaveBeenCalledOnce());
      expect(
        screen.getByRole('button', { name: 'Copy Prompt' }),
      ).toBeInTheDocument();
      expect(listener).not.toHaveBeenCalled();
    });
  });

  it('renders a CDN-backed generated output rail', () => {
    render(<HomeHero />);

    expect(screen.getByTestId('home-hero-output-carousel')).toBeInTheDocument();

    const cards = announcedCards();

    expect(cards).toHaveLength(HOME_OUTPUT_CAROUSEL_ASSETS.length);
    expect(cards.map((card) => card.getAttribute('data-poster'))).toEqual(
      HOME_OUTPUT_CAROUSEL_ASSETS.map((asset) => asset.poster),
    );
    expect(
      screen.queryByTestId('home-hero-output-wall'),
    ).not.toBeInTheDocument();
    expect(screen.queryByTestId('home-hero-card-deck')).not.toBeInTheDocument();
  });

  it('duplicates the row for the marquee without announcing it twice', () => {
    render(<HomeHero />);

    // Every card is on the page twice — that duplicate is what lets the row
    // loop without a visible restart — but only one copy is real content.
    expect(
      screen.getAllByTestId('home-hero-output-carousel-item'),
    ).toHaveLength(HOME_OUTPUT_CAROUSEL_ASSETS.length * 2);
    expect(announcedCards()).toHaveLength(HOME_OUTPUT_CAROUSEL_ASSETS.length);
  });

  it('gives the rail nothing to operate', () => {
    render(<HomeHero />);

    expect(
      screen.queryByRole('button', { name: /scroll/i }),
    ).not.toBeInTheDocument();
  });
});
