import { fireEvent, render, screen, within } from '@testing-library/react';
import { serviceLandingSlugs } from '@web-components/landing/service-landings.data';
import type { AnchorHTMLAttributes } from 'react';
import { describe, expect, it, vi } from 'vitest';
import ServiceLandingPage from './ServiceLandingPage';

vi.mock('next/link', () => ({
  default: ({
    children,
    href,
    ...props
  }: AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

vi.mock('@web-hooks/ui/use-marketing-entrance', () => ({
  useMarketingEntrance: () => ({ current: null }),
}));

vi.mock('@web-components/home/_footer', () => ({
  default: () => <footer>Footer</footer>,
}));

vi.mock('@web-components/landing/LandingFooter', () => ({
  default: () => <footer>Landing footer</footer>,
}));

vi.mock('@services/core/environment.service', () => ({
  EnvironmentService: {
    apps: { app: 'https://app.genfeed.ai' },
    bookingUrl: 'https://example.com/book',
  },
}));

const AGENT_LANDING_SLUGS = [
  'founder-content',
  'x',
  'linkedin',
  'instagram',
  'tiktok',
  'youtube',
  'threads',
  'facebook',
  'pinterest',
  'grow-your-audience',
  'show-up-every-day',
];
const LANDING_SLUGS = [...serviceLandingSlugs, 'custom-models'];

vi.mock('@ui/topbars/logo/TopbarLogo', () => ({
  default: () => <span>Logo</span>,
}));

vi.mock('@web-components/landing/BookingSection', () => ({
  default: () => <section id="book">Booking link</section>,
}));

describe('ServiceLandingPage', () => {
  it.each(
    LANDING_SLUGS.filter(
      (slug) => slug !== 'done-with-you' && !AGENT_LANDING_SLUGS.includes(slug),
    ),
  )(
    'offers self-serve first and a call on /%s, in the hero and the closing CTA',
    (slug) => {
      render(<ServiceLandingPage slug={slug} />);

      const startCreating = within(screen.getByRole('main')).getAllByRole(
        'link',
        {
          name: 'Start creating',
        },
      );
      const bookCall = within(screen.getByRole('main')).getAllByRole('link', {
        name: 'Book a call',
      });

      expect(startCreating).toHaveLength(2);
      expect(bookCall).toHaveLength(2);
      for (const link of startCreating) {
        expect(link).toHaveAttribute('href', 'https://app.genfeed.ai/sign-up');
      }
      // Service calls open the configured booking page directly.
      for (const link of bookCall) {
        expect(link).toHaveAttribute('href', 'https://example.com/book');
      }
      expect(screen.queryByText('Booking link')).not.toBeInTheDocument();
    },
  );

  it('offers only a booked call on /done-with-you, with no self-serve button, and closes with a booking link', () => {
    render(<ServiceLandingPage slug="done-with-you" />);

    const heroLinks = within(screen.getByRole('main'))
      .getAllByRole('link')
      .map((link) => link.textContent?.trim())
      .filter((label) => label === 'Book a call' || label === 'Start creating');

    expect(heroLinks[0]).toBe('Book a call');
    expect(heroLinks).not.toContain('Start creating');
    for (const link of screen.getAllByRole('link', { name: 'Book a call' })) {
      expect(link).toHaveAttribute('href', 'https://example.com/book');
    }
    expect(screen.getByText('Booking link')).toBeInTheDocument();
  });

  it('shows the monthly retainer in the service hero and leads the header with a call', () => {
    render(<ServiceLandingPage slug="done-with-you" />);
    expect(screen.getAllByText('From $999/month').length).toBeGreaterThan(0);
    const header = within(screen.getByRole('banner'));
    expect(header.getByRole('link', { name: 'Book a call' })).toHaveAttribute(
      'href',
      'https://example.com/book',
    );
    expect(
      screen.getByRole('heading', { name: 'What does pricing look like?' })
        .parentElement,
    ).toHaveTextContent('From $999/month');
  });

  it('carries what /services used to: smaller scopes and the focused pages', () => {
    render(<ServiceLandingPage slug="done-with-you" />);

    expect(
      screen.getByRole('heading', { name: 'Setup and training' }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('heading', { name: 'Content strategy' }),
    ).toBeInTheDocument();
    for (const href of [
      '/founder-content',
      '/custom-models',
      '/x',
      '/pinterest',
    ]) {
      expect(
        screen
          .getAllByRole('link')
          .some((link) => link.getAttribute('href') === href),
      ).toBe(true);
    }
  });

  it('keeps the scope sections off every other landing page', () => {
    render(<ServiceLandingPage slug="founder-content" />);

    expect(screen.queryByText('Smaller scopes')).not.toBeInTheDocument();
  });

  it('shows on /launch how one real release becomes content, and the price to start', () => {
    render(<ServiceLandingPage slug="launch" />);

    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(
      'You shipped it. Now show it.',
    );
    expect(
      screen.getByRole('link', { name: 'Release v0.3.22' }),
    ).toHaveAttribute(
      'href',
      'https://github.com/genfeedai/genfeed.ai/pull/13334',
    );
    for (const format of ['Post', 'Short video', 'Article']) {
      expect(screen.getByRole('heading', { name: format })).toBeInTheDocument();
    }
    expect(screen.getByText('Start with $5')).toBeInTheDocument();
    expect(
      screen.queryByText(/scoped on a call|sprint/i),
    ).not.toBeInTheDocument();
  });

  it.each(AGENT_LANDING_SLUGS)(
    'gives /%s one CTA: agent connection in the header, hero and closing',
    (slug) => {
      render(<ServiceLandingPage slug={slug} />);
      const header = within(screen.getByRole('banner'));
      const connect = header.getByRole('button', {
        name: 'Connect Agent',
      });
      expect(connect).toHaveAttribute('aria-haspopup', 'dialog');
      expect(connect).not.toHaveAttribute('target', '_blank');
      expect(
        screen.queryByRole('link', { name: 'Start creating' }),
      ).not.toBeInTheDocument();
      const body = within(screen.getByRole('main'));
      const actions = [
        ...screen.getByRole('main').querySelectorAll('button, a'),
      ].filter((link) =>
        ['Connect Agent', 'Start creating'].includes(link.textContent ?? ''),
      );
      expect(actions.map((link) => link.textContent)).toEqual([
        'Connect Agent',
        'Connect Agent',
      ]);
      for (const link of body.getAllByRole('button', {
        name: 'Connect Agent',
      })) {
        expect(link).toHaveAttribute('aria-haspopup', 'dialog');
      }
      expect(
        screen.queryByRole('link', { name: /book a call/i }),
      ).not.toBeInTheDocument();
      expect(
        screen.queryByText(/scoped on a call|before booking|retainer/i),
      ).not.toBeInTheDocument();
      expect(body.getByText(/Connect Codex, Claude/)).toBeInTheDocument();
      expect(body.getByText('Connect')).toBeInTheDocument();
      expect(body.getByText('Review')).toBeInTheDocument();
      expect(body.getByText('Approve before publishing')).toBeInTheDocument();
    },
  );

  it('changes only the headline between the two headline test pages', () => {
    const readPage = (slug: string) => {
      const { unmount } = render(<ServiceLandingPage slug={slug} />);
      const main = screen.getByRole('main');
      const heading = within(main).getByRole('heading', { level: 1 });
      const headline = heading.textContent;
      heading.remove();
      const rest = main.textContent;
      unmount();
      return { headline, rest };
    };

    const growth = readPage('grow-your-audience');
    const consistency = readPage('show-up-every-day');

    expect(growth.headline).toBe(
      'Grow your audience without living on social media',
    );
    expect(consistency.headline).toBe(
      "Show up every day, even when you're busy",
    );
    expect(growth.rest).toBe(consistency.rest);
  });

  it('tracks agent connection with the landing page identity', () => {
    const listener = vi.fn();
    window.addEventListener('genfeed:marketing:button-click', listener);
    render(<ServiceLandingPage slug="x" />);
    const body = within(screen.getByRole('main'));
    fireEvent.click(body.getAllByRole('button', { name: 'Connect Agent' })[0]);
    expect(listener).toHaveBeenCalledWith(
      expect.objectContaining({
        detail: {
          trackingData: { action: 'connect_agent' },
          trackingName: 'x_landing_click',
        },
      }),
    );
    window.removeEventListener('genfeed:marketing:button-click', listener);
  });

  it.each([
    ['linkedin', 'Grow your LinkedIn audience'],
    ['instagram', 'Grow your Instagram'],
    ['tiktok', 'Grow your TikTok'],
    ['youtube', 'Grow your YouTube channel'],
    ['threads', 'Grow on Threads'],
    ['facebook', 'Grow your Facebook Page'],
    ['pinterest', 'Grow your Pinterest traffic'],
  ])('renders the %s bio-link page headline', (slug, headline) => {
    render(<ServiceLandingPage slug={slug} />);

    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(
      headline,
    );
  });
});
