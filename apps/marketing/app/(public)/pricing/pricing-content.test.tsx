import { NO_MODEL_PRICES } from '@data/model-prices';
import {
  MARKUP_WORDING,
  SAMPLE_MODEL_PRICES,
} from '@data/model-prices.fixture';
import {
  formatOutputs,
  formatPrice,
  getLaunchPrice,
  getLaunchPriceTerm,
  getPlanByTier,
  getScalePlan,
} from '@genfeedai/pricing';
import { withSimulatedNumberLocale } from '@shared/localeTestUtils';
import { fireEvent, render, screen, within } from '@testing-library/react';
import type { ComponentProps, ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import PricingContent, { getPriceQualifier } from './pricing-content';

// Wraps the real launch helpers so one test can retire the promotion.
vi.mock('@genfeedai/pricing', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@genfeedai/pricing')>();

  return {
    ...actual,
    getLaunchPrice: vi.fn(actual.getLaunchPrice),
    getLaunchPriceTerm: vi.fn(actual.getLaunchPriceTerm),
  };
});

vi.mock('next/link', () => ({
  default: ({ children, href, ...props }: ComponentProps<'a'>) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

vi.mock('@web-components/PageLayout', () => ({
  default: ({
    children,
    title,
    description,
  }: {
    children: ReactNode;
    title: string;
    description: string;
  }) => (
    <div>
      <h1>{title}</h1>
      <p>{description}</p>
      {children}
    </div>
  ),
}));

vi.mock('@web-hooks/ui/use-marketing-entrance', () => ({
  useMarketingEntrance: () => ({ current: null }),
}));

vi.mock('@services/core/environment.service', () => ({
  EnvironmentService: {
    apps: { app: 'https://app.genfeed.test' },
    bookingUrl: 'https://calendar.app.google/S2Crg8uCe1dVnWRN6',
  },
}));

describe('PricingContent', () => {
  it('puts the solo plans in the first row and the team offers in small boxes below', () => {
    render(<PricingContent prices={SAMPLE_MODEL_PRICES} />);
    const card = (name: string) => screen.getByLabelText(name);
    const solo = ['Pay As You Go', 'Creator', 'Pro'].map(card);
    const teams = ['Team', 'Scale', 'Done with you'].map(card);

    expect(solo[0]).toHaveTextContent('$0');
    expect(solo[0]).not.toHaveTextContent('Free');
    expect(solo[1]).toHaveTextContent('$19');
    expect(solo[2]).toHaveTextContent('$39');
    expect(teams[0]).toHaveTextContent('$149');
    expect(teams[1]).toHaveTextContent('$499');
    expect(teams[2]).toHaveTextContent('$999');

    for (const row of [solo, teams]) {
      expect(row.map((item) => item.parentElement)).toEqual(
        row.map(() => row[0].parentElement),
      );
    }
    expect(solo[0].parentElement).not.toBe(teams[0].parentElement);
    expect(
      screen.getByRole('heading', { name: 'Pay As You Go' }),
    ).toBeInTheDocument();
    expect(solo[1]).not.toHaveTextContent('EARLYGENFEED');
    expect(solo[2]).not.toHaveTextContent('EARLYGENFEED');
  });

  it.each([
    ['Team', ['$149/mo', '15,000 credits included', '5 seats', 'Start Team']],
    [
      'Scale',
      ['$499/mo', '60,000 credits included', 'Unlimited seats', 'Start Scale'],
    ],
    [
      'Done with you',
      [
        'From $999/mo',
        'Content every day',
        '3-month minimum',
        'Usage and ads billed on top',
        'Book a call',
      ],
    ],
  ])(
    'says only the price, key facts and button on the %s box',
    (name, facts) => {
      render(<PricingContent prices={SAMPLE_MODEL_PRICES} />);
      const box = screen.getByLabelText(name);

      expect(within(box).queryAllByRole('listitem')).toEqual([]);
      expect(within(box).getAllByRole('link')).toHaveLength(1);
      expect(box.textContent?.replaceAll(' ', '')).toBe(
        [name, ...facts].join('').replaceAll(' ', ''),
      );
    },
  );

  it('never prints the per-credit price', () => {
    render(<PricingContent prices={SAMPLE_MODEL_PRICES} />);
    expect(screen.queryByText(/\$0\.01/)).not.toBeInTheDocument();
    expect(screen.queryByText(/\/credit/)).not.toBeInTheDocument();
  });

  it('compares the self-serve plans in a table', () => {
    render(<PricingContent prices={SAMPLE_MODEL_PRICES} />);
    const table = within(screen.getByRole('table', { name: 'Compare plans' }));
    expect(
      table.getAllByRole('columnheader').map((header) => header.textContent),
    ).toEqual(['Feature', 'Pay As You Go', 'Creator', 'Pro', 'Team', 'Scale']);
    const cells = (name: string) => {
      const row = table.getByRole('row', { name: new RegExp(`^${name}`) });
      expect(within(row).getByRole('rowheader', { name })).toBeInTheDocument();
      return [...row.querySelectorAll('td')].map((cell) => cell.textContent);
    };

    // The shared trends feed and credit-pack modules (Discovery, Messages,
    // Workflows) are open to every account without a subscription paywall.
    for (const name of [
      'Market trends feed',
      'Play trend videos in Genfeed',
      'Inbox and workflows',
    ]) {
      expect(cells(name)).toEqual(['✓', '✓', '✓', '✓', '✓']);
    }
    expect(cells('Watched competitors rescanned for you')).toEqual([
      '—',
      '✓',
      '✓',
      '✓',
      '✓',
    ]);
    // Scans are limited by plan rather than refused; the numbers are the ones
    // the API enforces.
    for (const name of ['Trend scans in your niche', 'Competitor ad scans']) {
      expect(cells(name)).toEqual([
        '1 a week',
        '2 a day',
        '5 a day',
        '10 a day',
        '25 a day',
      ]);
    }
    // Saving and remixing what a scan finds is open to every account.
    expect(cells('Save and remix what a scan finds')).toEqual([
      '✓',
      '✓',
      '✓',
      '✓',
      '✓',
    ]);
    expect(cells('Posts a day, per account')).toEqual([
      '5 after a top-up',
      '10 to 25',
      '10 to 25',
      '10 to 25',
      '10 to 25',
    ]);
    expect(cells('Agent model')).toEqual([
      'Default',
      'Your choice',
      'Your choice',
      'Your choice',
      'Your choice',
    ]);
    // Quality is metered by credits, so no plan sells it as a feature.
    expect(cells('Every quality level, Ultra included')).toEqual([
      'After a top-up',
      '✓',
      '✓',
      '✓',
      '✓',
    ]);
    // Done with you is sold on a call, so it has no column.
    expect(
      table.queryByRole('row', { name: /^Content made for you/ }),
    ).toBeNull();
    expect(table.queryByRole('row', { name: /^Ultra quality/ })).toBeNull();
  });

  it('names no app as the thing a plan unlocks', () => {
    const { container } = render(
      <PricingContent prices={SAMPLE_MODEL_PRICES} />,
    );

    expect(container.textContent).not.toContain(
      'Automation, Messages, Discovery',
    );
  });

  it('has no top-up row on the page that sells plans', () => {
    render(<PricingContent prices={SAMPLE_MODEL_PRICES} />);

    expect(screen.queryByText('$1,000')).not.toBeInTheDocument();
    expect(screen.queryByText('100,000 credits')).not.toBeInTheDocument();
    expect(screen.getAllByText(/Top up from \$10/)).toHaveLength(1);
  });

  it('offers the $5 start and no free credits', () => {
    render(<PricingContent prices={SAMPLE_MODEL_PRICES} />);
    const offer =
      'There are no free credits. Start with $5: it buys $10 of credits, and Genfeed writes your first X, Instagram and LinkedIn posts with them while it reads your brand.';

    // The Pay As You Go strip and the "How do I start?" FAQ answer.
    expect(screen.getAllByText(offer).length).toBeGreaterThan(0);
    expect(screen.queryByText(/when you sign up/)).not.toBeInTheDocument();
    expect(screen.queryByText(/verified card/)).not.toBeInTheDocument();
  });

  it('prices Done with you as a from price with a direct booking link', () => {
    render(<PricingContent prices={SAMPLE_MODEL_PRICES} />);
    const managed = within(screen.getByLabelText('Done with you'));
    expect(managed.getByText('$999')).toBeInTheDocument();
    expect(managed.getByText('3-month minimum')).toBeInTheDocument();
    expect(
      managed.getByText('Usage and ads billed on top'),
    ).toBeInTheDocument();
    expect(managed.queryByText(/performance fee/i)).toBeNull();
    expect(managed.getByRole('link', { name: 'Book a call' })).toHaveAttribute(
      'href',
      'https://calendar.app.google/S2Crg8uCe1dVnWRN6',
    );
  });

  it('sells Creator at $19 with 1,900 credits and no bring-your-own-key', () => {
    render(<PricingContent prices={SAMPLE_MODEL_PRICES} />);
    const creator = within(screen.getByLabelText('Creator'));

    expect(creator.getByText('$19')).toBeInTheDocument();
    expect(creator.getByText('1,900 credits included')).toBeInTheDocument();
    expect(creator.queryByText('Bring your own key')).not.toBeInTheDocument();
    expect(creator.queryByText('Brand model training')).not.toBeInTheDocument();
  });

  it('names what Pro unlocks on the Pro card', () => {
    render(<PricingContent prices={SAMPLE_MODEL_PRICES} />);
    const pro = within(screen.getByLabelText('Pro'));
    expect(
      pro.getByText('Trend scans in your niche: 5 a day'),
    ).toBeInTheDocument();
    expect(pro.getByText('Competitor ad scans: 5 a day')).toBeInTheDocument();
    expect(
      pro.getByText('Watched competitors rescanned for you'),
    ).toBeInTheDocument();
    expect(pro.getByText('4,900 credits included')).toBeInTheDocument();
    expect(pro.getAllByRole('listitem')[0]).toHaveTextContent(
      '4,900 credits included',
    );
    expect(pro.getByText('Bring your own key')).toBeInTheDocument();
  });

  it('keeps the details the small boxes leave out in the compare table', () => {
    render(<PricingContent prices={SAMPLE_MODEL_PRICES} />);
    const table = within(screen.getByRole('table', { name: 'Compare plans' }));
    const teamAndScale = (name: string) =>
      [
        ...table
          .getByRole('row', { name: new RegExp(`^${name}`) })
          .querySelectorAll('td'),
      ]
        .slice(-2)
        .map((cell) => cell.textContent);

    expect(teamAndScale('Client workspaces')).toEqual(['3', 'Unlimited']);
    expect(teamAndScale('Brand model training')).toEqual(['—', '✓']);
    expect(teamAndScale('API requests')).toEqual(['450/min', '600/min']);
  });

  it.each([
    [
      'Creator',
      [
        '1,900 credits included',
        '2 trend scans and 2 competitor ad scans a day',
        'Inbox and workflows',
        '10 to 25 posts a day per account',
        'Choose your agent model',
        '120 API requests/min',
      ],
    ],
    [
      'Pro',
      [
        '4,900 credits included',
        'Trend scans in your niche: 5 a day',
        'Competitor ad scans: 5 a day',
        'Watched competitors rescanned for you',
        'Play trend videos in Genfeed',
        'Inbox and workflows',
        '10 to 25 posts a day per account',
        'Choose your agent model',
        'Bring your own key',
      ],
    ],
  ])('shows one-line bullets on the %s card', (name, bullets) => {
    render(<PricingContent prices={SAMPLE_MODEL_PRICES} />);
    const items = within(screen.getByLabelText(name)).getAllByRole('listitem');

    expect(items.map((item) => item.textContent)).toEqual(bullets);
  });

  it('names no Enterprise promise the product does not deliver', () => {
    const { container } = render(
      <PricingContent prices={SAMPLE_MODEL_PRICES} />,
    );
    const text = container.textContent ?? '';

    expect(text).not.toMatch(/\bSSO\b/);
    expect(text).not.toMatch(/white-label/i);
    expect(text).not.toMatch(/99\.9/);
    expect(text).not.toMatch(/\bSLA\b/);
  });

  it('puts the launch price badge on Pro, not on Scale', () => {
    render(<PricingContent prices={SAMPLE_MODEL_PRICES} />);

    expect(screen.queryByText('Popular')).not.toBeInTheDocument();
    expect(
      within(screen.getByLabelText('Pro')).getByText('Launch price'),
    ).toBeInTheDocument();
    expect(
      within(screen.getByLabelText('Scale')).queryByText('Launch price'),
    ).not.toBeInTheDocument();
    expect(screen.getByText('Launch price').closest('.gsap-card')).toHaveClass(
      'bg-card',
    );
  });

  it.each([
    ['Creator', 'Start Creator', 'creator'],
    ['Pro', 'Start Pro', 'pro'],
    ['Team', 'Start Team', 'team'],
    ['Scale', 'Start Scale', 'scale'],
    ['Done with you', 'Book a call', 'done_with_you'],
  ])(
    'sends one pricing_plan_click event carrying the plan from the %s card',
    (card, buttonName, plan) => {
      const listener = vi.fn();
      window.addEventListener('genfeed:marketing:button-click', listener);
      render(<PricingContent prices={SAMPLE_MODEL_PRICES} />);

      fireEvent.click(
        within(screen.getByLabelText(card)).getByRole('link', {
          name: buttonName,
        }),
      );

      expect(listener).toHaveBeenCalledTimes(1);
      expect(listener.mock.calls[0][0].detail).toEqual({
        trackingData: { plan },
        trackingName: 'pricing_plan_click',
      });
      window.removeEventListener('genfeed:marketing:button-click', listener);
    },
  );

  it('sends one pricing_plan_click event carrying payg from the Pay As You Go button', () => {
    const listener = vi.fn();
    window.addEventListener('genfeed:marketing:button-click', listener);
    render(<PricingContent prices={SAMPLE_MODEL_PRICES} />);

    fireEvent.click(
      screen.getByRole('link', {
        name: getPlanByTier('payg').cta || 'Get Started',
      }),
    );

    expect(listener).toHaveBeenCalledTimes(1);
    expect(listener.mock.calls[0][0].detail).toEqual({
      trackingData: { plan: 'payg' },
      trackingName: 'pricing_plan_click',
    });
    window.removeEventListener('genfeed:marketing:button-click', listener);
  });

  it('shows Pro at the launch price with the full price crossed out', () => {
    render(<PricingContent prices={SAMPLE_MODEL_PRICES} />);
    const pro = within(screen.getByLabelText('Pro'));

    expect(pro.getByText('$49').tagName).toBe('DEL');
    expect(pro.getByText('$39')).not.toHaveClass('line-through');
    expect(pro.queryByText(/EARLYGENFEED/)).not.toBeInTheDocument();
  });

  it('states the 12-month term of the Pro launch price in a tooltip on $39', async () => {
    render(<PricingContent prices={SAMPLE_MODEL_PRICES} />);
    const pro = within(screen.getByLabelText('Pro'));

    // Keyboard focus always follows a key press (Tab).
    fireEvent.keyDown(document.body, { key: 'Tab' });
    fireEvent.focus(pro.getByText('$39'));

    expect(await screen.findByRole('tooltip')).toHaveTextContent(
      '12 months at $39, then $49',
    );
  });

  it('adds no line under the Pro price for the term', () => {
    render(<PricingContent prices={SAMPLE_MODEL_PRICES} />);
    const pro = within(screen.getByLabelText('Pro'));

    expect(pro.queryByText(/12 months/)).not.toBeInTheDocument();
  });

  it('states the 12-month term of the Pro launch price in the FAQ', () => {
    render(<PricingContent prices={SAMPLE_MODEL_PRICES} />);

    expect(
      screen.getByText('How long does the Pro launch price last?'),
    ).toBeInTheDocument();
    expect(screen.getByText('12 months at $39, then $49.')).toBeInTheDocument();
  });

  describe('once the launch promotion is retired', () => {
    afterEach(() => {
      vi.mocked(getLaunchPrice).mockRestore();
      vi.mocked(getLaunchPriceTerm).mockRestore();
    });

    it('shows Pro at the full price with no term anywhere', () => {
      vi.mocked(getLaunchPrice).mockReturnValue(null);
      vi.mocked(getLaunchPriceTerm).mockReturnValue(null);
      render(<PricingContent prices={SAMPLE_MODEL_PRICES} />);
      const pro = within(screen.getByLabelText('Pro'));

      expect(pro.getByText('$49').tagName).not.toBe('DEL');
      expect(pro.queryByText('$39')).not.toBeInTheDocument();
      expect(screen.queryByText(/launch price/i)).not.toBeInTheDocument();
      expect(screen.queryByText(/12 months/)).not.toBeInTheDocument();
    });
  });

  it('does not strike through the Scale price', () => {
    render(<PricingContent prices={SAMPLE_MODEL_PRICES} />);

    expect(screen.getByText('$499')).not.toHaveClass('line-through');
  });

  it('formats public pricing numbers deterministically across runtime locales', async () => {
    await withSimulatedNumberLocale('de-DE', async () => {
      await Promise.resolve();
      render(<PricingContent prices={SAMPLE_MODEL_PRICES} />);

      expect(screen.getByText('$999')).toBeInTheDocument();
      expect(screen.getByText('60,000 credits included')).toBeInTheDocument();
      expect(screen.getByText('4,900 credits included')).toBeInTheDocument();
    });
  });

  it('keeps shared price formatters deterministic across runtime locales', () => {
    withSimulatedNumberLocale('de-DE', () => {
      expect(formatPrice(1_000_000)).toBe('$1,000,000');
      expect(formatOutputs({ images: 1_000_000 })).toBe('1,000,000 images');
    });
  });

  it('uses explicit subscription qualifiers when included credits are absent', () => {
    const scalePlan = getScalePlan();

    expect(getPriceQualifier({ ...scalePlan, includedCredits: null })).toBe(
      'Monthly subscription',
    );
    expect(
      getPriceQualifier({ ...scalePlan, includedCredits: undefined }),
    ).toBe('Monthly subscription');
  });

  it('says nothing but the credit grant under the price', () => {
    // Seats, organizations, and API access are bullets. Repeating any of them
    // here is what made the Scale card read "Unlimited seats" twice.
    expect(getPriceQualifier(getScalePlan())).toBe('60,000 credits included');
    expect(getPriceQualifier(getPlanByTier('payg'))).toBe('No monthly fee');
  });

  function outputCost(label: string): string | null | undefined {
    return screen.getByText(label).nextElementSibling?.textContent;
  }

  it('quotes the model prices it is given', () => {
    render(<PricingContent prices={SAMPLE_MODEL_PRICES} />);

    expect(outputCost('Image (1K–2K)')).toBe('11–19 credits');
    expect(outputCost('Image (4K)')).toBe('123 credits');
    expect(outputCost('Short video (8s)')).toBe('88–1,234 credits');
    expect(outputCost('Avatar clip (4s)')).toBe('33–77 credits');
    expect(outputCost('Voiceover (1,000 characters)')).toBe('5–9 credits');
    expect(outputCost('Article / SEO post')).toBe('Quoted by length');
    expect(screen.getByText(/MiniMax H3/)).toHaveTextContent(/768P.*2K/);
  });

  it.each([
    ['en', 'In Studio'],
    ['de', 'In Studio'],
    ['es', 'En Studio'],
    ['fr', 'Dans Studio'],
  ] as const)(
    'shows no number in %s for a price it does not have',
    (locale, text) => {
      render(<PricingContent locale={locale} prices={NO_MODEL_PRICES} />);

      expect(screen.getAllByText(text)).toHaveLength(5);
      expect(screen.getByText(/MiniMax H3/)).not.toHaveTextContent('%');
    },
  );

  it.each([
    ['en', 'Studio shows it before you generate'],
    ['de', 'Studio zeigt ihn vor dem Generieren an'],
    ['es', 'Studio lo muestra antes de generar'],
    ['fr', 'Studio l’affiche avant la génération'],
  ] as const)(
    'says in %s that the price is in credits and shown first, not what we add to it',
    (locale, text) => {
      const { container } = render(
        <PricingContent locale={locale} prices={SAMPLE_MODEL_PRICES} />,
      );

      expect(container).toHaveTextContent(text);
      expect(container).not.toHaveTextContent(MARKUP_WORDING);
    },
  );

  it('states how long unposted videos are stored on each plan', () => {
    render(<PricingContent prices={SAMPLE_MODEL_PRICES} />);
    const cells = within(
      screen.getByRole('rowheader', { name: 'Unposted video storage' })
        .parentElement as HTMLElement,
    ).getAllByRole('cell');

    // Pay-as-you-go, Creator, Pro, Team, Scale.
    expect(cells.map((cell) => cell.textContent)).toEqual([
      '7 days',
      '30 days',
      '30 days',
      '30 days',
      '30 days',
    ]);
    expect(
      screen.getByText(/Videos you have not posted are kept for 7 days/),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        /attached only to a draft, cancelled, or skipped post is not kept/,
      ),
    ).toBeInTheDocument();
  });

  describe('in a translated language', () => {
    it.each([
      ['fr', 'Tarifs', 'Comparer les offres'],
      ['de', 'Preise', 'Tarife vergleichen'],
      ['es', 'Precios', 'Compara los planes'],
    ] as const)(
      'words %s in its own language with the same prices',
      (locale, title, compareTitle) => {
        const { container } = render(
          <PricingContent locale={locale} prices={SAMPLE_MODEL_PRICES} />,
        );

        expect(
          screen.getByRole('heading', { name: compareTitle }),
        ).toBeInTheDocument();
        expect(screen.getAllByText(title).length).toBeGreaterThan(0);
        expect(container.textContent).toContain('$49');
        expect(container.textContent).not.toContain('Compare plans');
        expect(container.textContent).not.toContain('Launch price');
        expect(container.textContent).not.toContain('Frequently');
        expect(container.textContent).toContain('$39');
      },
    );
  });
});
