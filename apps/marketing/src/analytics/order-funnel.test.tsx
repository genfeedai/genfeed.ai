import { EVENT_PAGES } from '@genfeedai/contracts/constants';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ChristmasFlowProvider } from '@web-components/christmas/christmas-flow';
import { OpenChristmasFlowButton } from '@web-components/christmas/christmas-flow-buttons';
import { filmCopy } from '@web-components/christmas/film-copy';
import { FilmOrderPage } from '@web-components/christmas/film-order';
import { getChristmasCopy } from '@website-src/i18n/copy/christmas';
import type { MarketingLocale } from '@website-src/i18n/locale-codes';
import type { BeforeSendFn, CaptureResult } from 'posthog-js';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { safeFilmProperties, safeOrderProperties } from './film-funnel';
import {
  captureWebsiteAnalyticsEvent,
  initWebsiteAnalytics,
} from './posthog-client';

// The whole path from the button to the wire: the real client and its
// before_send, with only the SDK's transport replaced.
const { sent, sdk, checkout, get, photoCheckout } = vi.hoisted(() => {
  // The client reads its key when it is first imported.
  process.env.NEXT_PUBLIC_POSTHOG_KEY = 'phc_testkey';
  const sent: {
    event: string;
    options: unknown;
    properties: Record<string, unknown>;
  }[] = [];
  let beforeSend: BeforeSendFn;
  return {
    checkout: vi.fn(),
    get: vi.fn(),
    photoCheckout: vi.fn(),
    sdk: {
      init: (_key: string, config: { before_send: BeforeSendFn }) => {
        beforeSend = config.before_send;
      },
      capture: (event: string, properties: object, options?: unknown) => {
        const result = beforeSend({
          event,
          // What posthog-js adds to every event.
          properties: {
            ...properties,
            $current_url: window.location.href,
            $pathname: window.location.pathname,
            $host: 'genfeed.ai',
            $raw_user_agent: 'Phone',
            $timezone: 'Europe/Paris',
            distinct_id: '$posthog_cookieless',
            title: 'private title',
          },
        } as unknown as CaptureResult);
        if (result && !Array.isArray(result)) {
          sent.push({
            event,
            options,
            properties: (result as CaptureResult).properties,
          });
        }
      },
    },
    sent,
  };
});
vi.mock('posthog-js', () => ({ default: sdk }));
vi.mock('@web-components/christmas/christmas-api', async (original) => ({
  ...(await original<
    typeof import('@web-components/christmas/christmas-api')
  >()),
  filmCheckout: (...args: unknown[]) => checkout(...args),
  getFilm: () => get(),
  startEventCheckout: () => photoCheckout(),
  uploadEventPhoto: async () => ({ uploadId: 'up-1' }),
}));

const TOKEN = 'secret-order-token';
const order = {
  addons: [],
  currency: 'eur',
  extraPeople: 0,
  files: {},
  filmType: 'kids',
  hasLetter: false,
  names: ['Mia'],
  paid: false,
  phase: 'preview',
  slug: 'christmas',
  tier: 'classic',
};
const named = (event: string) => sent.filter((item) => item.event === event);

beforeAll(async () => {
  vi.stubGlobal('requestIdleCallback', (run: () => void) => run());
  initWebsiteAnalytics();
  await new Promise((resolve) => setImmediate(resolve));
});

beforeEach(async () => {
  sent.length = 0;
  get.mockReset().mockResolvedValue(order);
  checkout.mockReset().mockResolvedValue({ url: '#stripe' });
  vi.spyOn(document, 'cookie', 'get').mockReturnValue(
    'genfeed_consent=granted',
  );
});

async function buy(locale: MarketingLocale) {
  const prefix = locale === 'en' ? '' : `/${locale}`;
  window.history.replaceState(
    null,
    '',
    `${prefix}/christmas/film/${TOKEN}?session_id=cs_secret`,
  );
  window.history.replaceState(null, '', `${prefix}/christmas/film/${TOKEN}`);
  const view = render(
    <FilmOrderPage locale={locale} slug="christmas" token={TOKEN} />,
  );
  fireEvent.click(
    await screen.findByRole('button', {
      name: (name) => name.includes(filmCopy(locale).t('buy')),
    }),
  );
  return view;
}

describe('funnel events from a private order page', () => {
  it.each(['en', 'fr', 'de', 'es'] as const)(
    'sends event_checkout_started in %s without the order address',
    async (locale) => {
      const view = await buy(locale);
      await waitFor(() =>
        expect(named('event_checkout_started')).toHaveLength(1),
      );
      const [{ options, properties }] = named('event_checkout_started');
      expect(properties).toMatchObject({
        $host: 'genfeed.ai',
        $raw_user_agent: 'Phone',
        locale,
        product: 'film',
        slug: 'christmas',
        tier: 'classic',
      });
      expect(options).toEqual({
        send_instantly: true,
        transport: 'sendBeacon',
      });
      expect(named('event_preview_viewed')).toHaveLength(1);
      expect(JSON.stringify(sent)).not.toContain(TOKEN);
      expect(JSON.stringify(sent)).not.toContain('private title');
      view.unmount();
    },
  );

  it('records a checkout that could not be created', async () => {
    checkout.mockRejectedValue(new TypeError('offline'));
    await buy('de');
    await waitFor(() =>
      expect(named('film_questionnaire')[0]?.properties).toMatchObject({
        $raw_user_agent: 'Phone',
        action: 'submit_failed',
        reason: 'network',
        stage: 'checkout',
      }),
    );
    expect(named('event_checkout_started')).toHaveLength(0);
    expect(JSON.stringify(sent)).not.toContain(TOKEN);
  });
});

describe('funnel events from the photo flow', () => {
  it.each(['en', 'fr', 'de', 'es'] as const)(
    'sends event_checkout_started in %s before leaving for Stripe',
    async (locale) => {
      photoCheckout.mockResolvedValue({ url: '#stripe' });
      vi.stubGlobal(
        'URL',
        Object.assign(URL, {
          createObjectURL: () => 'blob:preview',
          revokeObjectURL: () => undefined,
        }),
      );
      window.history.replaceState(null, '', '/christmas');
      const copy = getChristmasCopy(locale);
      const view = render(
        <ChristmasFlowProvider
          config={EVENT_PAGES.christmas}
          copy={copy}
          locale={locale}
        >
          <OpenChristmasFlowButton>open</OpenChristmasFlowButton>
        </ChristmasFlowProvider>,
      );
      fireEvent.click(screen.getByRole('button', { name: 'open' }));
      fireEvent.change(screen.getByTestId('christmas-photo-input'), {
        target: { files: [new File(['x'], 'me.png', { type: 'image/png' })] },
      });
      const next = screen.getByRole('button', { name: copy.upload.next });
      await waitFor(() => expect(next).toBeEnabled());
      fireEvent.click(next);
      fireEvent.click(
        await screen.findByRole('button', {
          name: new RegExp(copy.looksStep.continue),
        }),
      );
      const email = await screen.findByLabelText(copy.checkout.emailLabel);
      fireEvent.change(email, { target: { value: 'buyer@example.com' } });
      const form = email.closest('form');
      if (!form) throw new Error('No checkout form');
      fireEvent.submit(form);
      await waitFor(() =>
        expect(named('event_checkout_started')).toHaveLength(1),
      );
      expect(named('event_checkout_started')[0]).toMatchObject({
        options: { send_instantly: true, transport: 'sendBeacon' },
        properties: { locale, product: 'photos', slug: 'christmas' },
      });
      expect(JSON.stringify(sent)).not.toContain('buyer@example.com');
      view.unmount();
    },
  );
});

describe('a replacement photo that is still converting', () => {
  it('cannot be paid for with the previous upload', async () => {
    vi.stubGlobal('createImageBitmap', () => new Promise(() => {}));
    vi.stubGlobal(
      'URL',
      Object.assign(URL, {
        createObjectURL: () => 'blob:preview',
        revokeObjectURL: () => undefined,
      }),
    );
    window.history.replaceState(null, '', '/christmas');
    const copy = getChristmasCopy('en');
    const view = render(
      <ChristmasFlowProvider
        config={EVENT_PAGES.christmas}
        copy={copy}
        locale="en"
      >
        <OpenChristmasFlowButton>open</OpenChristmasFlowButton>
      </ChristmasFlowProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'open' }));
    const input = screen.getByTestId('christmas-photo-input');
    fireEvent.change(input, {
      target: { files: [new File(['x'], 'a.png', { type: 'image/png' })] },
    });
    const next = screen.getByRole('button', { name: copy.upload.next });
    await waitFor(() => expect(next).toBeEnabled());
    const large = new File(['x'], 'b.png', { type: 'image/png' });
    Object.defineProperty(large, 'size', { value: 20 * 1024 * 1024 });
    fireEvent.change(input, { target: { files: [large] } });
    expect(next).toBeDisabled();
    view.unmount();
  });
});

describe('private pages', () => {
  it.each(['/christmas/photos/secret', '/christmas/thanks', '/gifts/secret'])(
    'still sends nothing from %s',
    (path) => {
      window.history.replaceState(null, '', path);
      captureWebsiteAnalyticsEvent('event_checkout_started', {
        slug: 'christmas',
      });
      expect(sent).toHaveLength(0);
    },
  );
});

describe('failures in the photo flow', () => {
  it('records a refused photo and a checkout that could not be created', async () => {
    photoCheckout.mockRejectedValue(new TypeError('offline'));
    vi.stubGlobal(
      'URL',
      Object.assign(URL, {
        createObjectURL: () => 'blob:preview',
        revokeObjectURL: () => undefined,
      }),
    );
    window.history.replaceState(null, '', '/fr/christmas');
    const copy = getChristmasCopy('fr');
    render(
      <ChristmasFlowProvider
        config={EVENT_PAGES.christmas}
        copy={copy}
        locale="fr"
      >
        <OpenChristmasFlowButton>open</OpenChristmasFlowButton>
      </ChristmasFlowProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'open' }));
    const input = screen.getByTestId('christmas-photo-input');
    fireEvent.change(input, {
      target: { files: [new File(['x'], 'a.pdf', { type: 'text/plain' })] },
    });
    await screen.findByRole('alert');
    fireEvent.change(input, {
      target: { files: [new File(['x'], 'me.png', { type: 'image/png' })] },
    });
    const next = screen.getByRole('button', { name: copy.upload.next });
    await waitFor(() => expect(next).toBeEnabled());
    fireEvent.click(next);
    fireEvent.click(
      await screen.findByRole('button', {
        name: new RegExp(copy.looksStep.continue),
      }),
    );
    const email = await screen.findByLabelText(copy.checkout.emailLabel);
    fireEvent.change(email, { target: { value: 'buyer@example.com' } });
    const form = email.closest('form');
    if (!form) throw new Error('No checkout form');
    fireEvent.submit(form);
    await waitFor(() =>
      expect(named('film_questionnaire')).toMatchObject([
        {
          properties: {
            action: 'validation_blocked',
            product: 'photos',
            reason: 'file_type',
            stage: 'upload',
          },
        },
        {
          properties: {
            action: 'submit_failed',
            product: 'photos',
            reason: 'network',
            stage: 'checkout',
          },
        },
      ]),
    );
  });
});

describe('rebuilt event properties', () => {
  it('keeps what cookieless ingestion needs to accept the event', () => {
    const plumbing = { $host: 'genfeed.ai', $raw_user_agent: 'Phone' };
    expect(
      safeFilmProperties({
        ...plumbing,
        action: 'started',
        locale: 'en',
        step: 1,
      }),
    ).toMatchObject(plumbing);
  });

  it('drops values this site did not write', () => {
    const properties = safeOrderProperties({
      addons: ['book', 'mia@example.com'],
      email: 'mia@example.com',
      locale: 'mia',
      slug: 'christmas',
      tier: TOKEN,
      value: 'mia',
    });
    expect(properties).toEqual({
      $cookieless_mode: true,
      $process_person_profile: false,
      addons: ['book'],
      slug: 'christmas',
    });
  });
});
