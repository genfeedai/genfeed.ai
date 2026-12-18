import { EVENT_PAGES } from '@genfeedai/contracts/constants';
import { render, screen } from '@testing-library/react';
import { getChristmasCopy } from '@website-src/i18n/copy/christmas';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { EventCheckoutSession } from './christmas-api';
import ChristmasThanks from './christmas-thanks';

const trackChristmasPurchase = vi.fn();

vi.mock('./christmas-track', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./christmas-track')>()),
  trackChristmasPurchase: (...args: unknown[]) =>
    trackChristmasPurchase(...args),
}));

const getEventCheckoutSession = vi.fn();

vi.mock('./christmas-api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./christmas-api')>()),
  getEventCheckoutSession: (...args: unknown[]) =>
    getEventCheckoutSession(...args),
}));

vi.mock('@ui/layouts/lightbox/ImageLightbox', () => ({
  default: () => null,
}));

const photo = (
  position: number,
  status: 'failed' | 'pending' | 'ready' | 'running',
) => ({
  height: 2048,
  lookKey: 'christmas-card',
  position,
  status,
  url: status === 'ready' ? `https://img.example/${position}.jpg` : undefined,
  width: 1600,
});

function renderThanks(session: EventCheckoutSession) {
  getEventCheckoutSession.mockResolvedValue(session);
  const copy = getChristmasCopy('en');
  render(
    <ChristmasThanks
      config={EVENT_PAGES.christmas}
      copy={copy}
      locale="en"
      sessionId="cs_1"
    />,
  );
  return copy;
}

describe('Christmas thanks page', () => {
  beforeEach(() => {
    getEventCheckoutSession.mockReset();
    trackChristmasPurchase.mockReset();
  });

  it('reports a paid order once, at the pack price, to the ad platforms', async () => {
    const copy = renderThanks({
      emailMasked: 'b***@example.com',
      photos: [photo(0, 'ready'), photo(1, 'running'), photo(2, 'pending')],
      status: 'generating',
    });

    await screen.findByRole('heading', { name: copy.thanks.makingHeading });

    expect(trackChristmasPurchase).toHaveBeenCalledTimes(1);
    expect(trackChristmasPurchase).toHaveBeenCalledWith({
      currency: 'usd',
      locale: 'en',
      photos: 3,
      value: 4.99,
    });
  });

  it('reports nothing for an order that failed', async () => {
    renderThanks({
      emailMasked: 'b***@example.com',
      photos: [photo(0, 'failed')],
      status: 'failed',
    });

    await screen.findByRole('status');

    expect(trackChristmasPurchase).not.toHaveBeenCalled();
  });

  it('shows and reports a partly failed order without calling it ready', async () => {
    const copy = renderThanks({
      emailMasked: 'b***@example.com',
      photos: [photo(0, 'ready'), photo(1, 'failed'), photo(2, 'ready')],
      status: 'failed',
    });

    expect(await screen.findByText(copy.thanks.failed)).toBeVisible();
    expect(screen.getAllByRole('img')).toHaveLength(2);
    expect(screen.getByText('2 of 3 photos ready')).toBeVisible();
    expect(
      screen.queryByRole('heading', { name: copy.thanks.readyHeading }),
    ).not.toBeInTheDocument();
    expect(trackChristmasPurchase).toHaveBeenCalledTimes(1);
  });

  it('shows the photos appearing: finished ones as pictures, the rest as placeholders', async () => {
    const copy = renderThanks({
      emailMasked: 'b***@example.com',
      photos: [photo(0, 'ready'), photo(1, 'running'), photo(2, 'pending')],
      status: 'generating',
    });

    expect(
      await screen.findByRole('heading', { name: copy.thanks.makingHeading }),
    ).toBeVisible();
    expect(await screen.findAllByRole('img')).toHaveLength(1);
    expect(screen.getByText('1 of 3 photos ready')).toBeVisible();
    expect(screen.queryByText('Payment received')).not.toBeInTheDocument();
  });

  it('says the photos are ready once every photo is done', async () => {
    const copy = renderThanks({
      emailMasked: 'b***@example.com',
      photos: [photo(0, 'ready'), photo(1, 'ready'), photo(2, 'ready')],
      status: 'ready',
    });

    expect(
      await screen.findByRole('heading', { name: copy.thanks.readyHeading }),
    ).toBeVisible();
    expect(screen.getAllByRole('img')).toHaveLength(3);
    expect(screen.getByText('3 of 3 photos ready')).toBeVisible();
  });
});
