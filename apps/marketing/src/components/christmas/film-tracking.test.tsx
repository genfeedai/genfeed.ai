import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { StrictMode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { formatPrice } from './christmas-format';
import { filmCopy } from './film-copy';
import { FilmOrderPage } from './film-order';
import { progressCopy } from './film-progress-copy';

const get = vi.fn();
const checkout = vi.fn();
vi.mock('./christmas-api', async (original) => ({
  ...(await original<typeof import('./christmas-api')>()),
  getFilm: (token: string, session: string | null) => get(token, session),
  filmCheckout: (...args: unknown[]) => checkout(...args),
}));
vi.mock('@website-src/analytics/posthog-client', () => ({
  captureWebsiteAnalyticsEvent: vi.fn(),
}));

const order = {
  slug: 'christmas',
  names: ['Mia'],
  filmType: 'kids',
  tier: 'classic',
  files: {},
  addons: [],
  extraPeople: 0,
  hasLetter: false,
};
const page = (
  <StrictMode>
    <FilmOrderPage slug="christmas" token="private" locale="en" />
  </StrictMode>
);
const cases = [
  { currency: 'eur', value: 39.9, addon: false },
  { currency: 'usd', value: 14.99, addon: true },
] as const;
const { t } = filmCopy('en');
const p = progressCopy('en');
const currentStep = () => document.querySelector('[aria-current="step"]');
describe('film conversions in the Christmas GTM data layer', () => {
  beforeEach(() => {
    window.dataLayer = [];
    window.history.replaceState(null, '', '/christmas/film/private');
    get.mockReset();
    checkout.mockReset().mockResolvedValue({ url: '#stripe' });
  });
  afterEach(() => {
    window.history.replaceState(null, '', '/');
    window.dataLayer = undefined;
  });

  it('shows each pet in the order summary and the total', async () => {
    get.mockResolvedValue({
      ...order,
      currency: 'eur',
      paid: false,
      phase: 'preview',
      extraPeople: 1,
      pets: ['Bruno'],
    });
    render(page);
    const line = (await screen.findByText(/Bruno/)).closest(
      '[data-slot="meta-line"]',
    );
    expect(line).toHaveTextContent(
      `2 × ${t('extraPerson')} Bruno ${formatPrice(980, 'en')}`,
    );
    const buy = screen.getByRole('button', {
      name: (name) => name.includes(t('buy')),
    });
    expect(buy).toHaveTextContent(formatPrice(4970, 'en'));
    fireEvent.click(buy);
    await waitFor(() =>
      expect(checkout).toHaveBeenCalledWith('private', 'classic', [
        'extraPerson',
      ]),
    );
  });

  it.each(cases)(
    'pushes event_checkout_started for the selected purchase in $currency',
    async ({ currency, value, addon }) => {
      get.mockResolvedValue({
        ...order,
        currency,
        paid: addon,
        phase: addon ? 'script' : 'preview',
        tier: addon ? 'classic' : 'keepsake',
      });
      render(page);
      if (addon) {
        const book = await screen.findByRole('button', {
          name: (name) => name.includes(t('book')),
        });
        fireEvent.click(book);
        expect(book).toHaveAttribute('aria-pressed', 'true');
      } else {
        await screen.findByRole('radiogroup', { name: t('versions') });
        const classic = screen.getByRole('radio', { name: /1:30/ });
        fireEvent.click(classic);
        expect(classic).toBeChecked();
      }
      fireEvent.click(
        screen.getByRole('button', {
          name: (name) => name.includes(t(addon ? 'more' : 'buy')),
        }),
      );
      await waitFor(() =>
        expect(
          window.dataLayer?.filter(
            (item) => item.event === 'event_checkout_started',
          ),
        ).toEqual([
          {
            event: 'event_checkout_started',
            slug: 'christmas',
            currency: currency.toUpperCase(),
            locale: 'en',
            value,
            product: 'film',
            tier: 'classic',
            addons: addon ? 'book' : '',
          },
        ]),
      );
      expect(checkout).toHaveBeenCalledWith(
        'private',
        'classic',
        addon ? ['book'] : [],
      );
      expect(
        window.dataLayer?.some((item) => item.event === 'event_purchase'),
      ).toBe(false);
    },
  );

  it.each(cases)(
    'reports only the confirmed session amount once on the $currency thank-you return',
    async ({ currency, value, addon }) => {
      window.history.replaceState(
        null,
        '',
        '/christmas/film/private?session_id=cs_test_paid',
      );
      get.mockImplementation(
        async (_token: string, session: string | null) => ({
          ...order,
          currency,
          paid: true,
          phase: 'script',
          amountCents: addon ? 5498 : 3990,
          purchase:
            session === 'cs_test_paid'
              ? {
                  amountCents: addon ? 1499 : 3990,
                  addons: addon ? ['book'] : [],
                }
              : undefined,
        }),
      );
      const first = render(page);
      await waitFor(() =>
        expect(window.dataLayer).toEqual([
          {
            event: 'event_purchase',
            slug: 'christmas',
            currency: currency.toUpperCase(),
            locale: 'en',
            value,
            product: 'film',
            tier: 'classic',
            addons: addon ? 'book' : '',
          },
        ]),
      );
      expect(window.location.search).toBe('');
      first.unmount();
      render(page);
      await screen.findByText(t('writing'));
      expect(get).toHaveBeenLastCalledWith('private', null);
      expect(window.dataLayer).toHaveLength(1);
    },
  );
  it('ignores a paid return without a confirmed checkout', async () => {
    window.history.replaceState(
      null,
      '',
      '/christmas/film/private?session_id=unconfirmed',
    );
    get.mockResolvedValue({
      ...order,
      currency: 'eur',
      paid: true,
      phase: 'script',
    });
    render(page);
    await screen.findByText(t('extras'));
    expect(
      window.dataLayer?.some((item) => item.event === 'event_purchase'),
    ).toBe(false);
  });

  it('never offers the film again while the payment is being confirmed', async () => {
    window.history.replaceState(
      null,
      '',
      '/christmas/film/private?session_id=unconfirmed',
    );
    get.mockResolvedValue({
      ...order,
      currency: 'eur',
      paid: false,
      phase: 'preview',
    });
    render(page);
    await screen.findByRole('heading', { name: p('confirmTitle') });
    expect(currentStep()).toHaveTextContent(p('confirm'));
    expect(screen.queryAllByRole('button')).toHaveLength(0);
    expect(window.dataLayer).toEqual([]);
  });

  it.each(['script', 'scenes', 'render'] as const)(
    'shows a paid film at its %s step',
    async (phase) => {
      get.mockResolvedValue({ ...order, currency: 'eur', paid: true, phase });
      render(page);
      await screen.findByRole('heading', { name: p(`${phase}Title`) });
      expect(currentStep()).toHaveTextContent(p(phase));
      expect(screen.getByText(p('close'))).toBeInTheDocument();
    },
  );

  it('tells a buyer whose paid film stopped how to get it or their money', async () => {
    get.mockResolvedValue({
      ...order,
      currency: 'eur',
      paid: true,
      phase: 'failed',
    });
    render(page);
    expect(await screen.findByRole('alert')).toHaveTextContent(
      /support@genfeed\.ai.*refund/,
    );
    expect(currentStep()).toBeNull();
  });

  it('does not call an order lost when it only failed to load', async () => {
    get.mockRejectedValue(new Error('offline'));
    render(page);
    expect(await screen.findByRole('alert')).toHaveTextContent(p('offline'));
  });
});
