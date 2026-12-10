import { render, screen } from '@testing-library/react';
import { getChristmasCopy } from '@website-src/i18n/copy/christmas';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { EventCheckoutSession } from './christmas-api';
import ChristmasThanks from './christmas-thanks';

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
  render(<ChristmasThanks copy={copy} locale="en" sessionId="cs_1" />);
  return copy;
}

describe('Christmas thanks page', () => {
  beforeEach(() => {
    getEventCheckoutSession.mockReset();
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
