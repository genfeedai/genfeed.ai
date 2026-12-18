import { EVENT_PAGES } from '@genfeedai/contracts/constants';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { getChristmasCopy } from '@website-src/i18n/copy/christmas';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { EventApiError, type EventOrderView } from './christmas-api';
import ChristmasPhotos from './christmas-photos';

const getEventOrder = vi.fn();
const addEventLooks = vi.fn();
const regenerateEventPhoto = vi.fn();

vi.mock('./christmas-api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./christmas-api')>()),
  addEventLooks: (...args: unknown[]) => addEventLooks(...args),
  getEventOrder: (...args: unknown[]) => getEventOrder(...args),
  regenerateEventPhoto: (...args: unknown[]) => regenerateEventPhoto(...args),
}));

vi.mock('./film-start', () => ({
  FilmStart: () => <div data-testid="film-start" />,
}));

vi.mock('@ui/layouts/lightbox/ImageLightbox', () => ({
  default: ({
    index,
    items,
    open,
  }: {
    index: number;
    items: Array<{ alt: string }>;
    open: boolean;
  }) => (open ? <div data-testid="viewer">{items[index]?.alt}</div> : null),
}));

const image = (n: number) => ({
  height: 1500,
  url: `https://img.example/${n}.jpg`,
  width: 1200,
});

const ready: EventOrderView = {
  emailMasked: 'b***@example.com',
  expiresAt: '2027-01-08T00:00:00.000Z',
  looks: [
    {
      failed: [],
      images: [image(1), image(2), image(3)],
      key: 'christmas-card',
      label: 'Christmas card',
    },
    {
      failed: [],
      images: [image(4), image(5), image(6)],
      key: 'christmas-snow-globe',
      label: 'Snow globe',
    },
  ],
  photoCount: 6,
  slug: 'christmas',
  status: 'ready',
};

function renderPage(locale: 'en' | 'de' = 'en') {
  const copy = getChristmasCopy(locale);
  render(
    <ChristmasPhotos
      config={EVENT_PAGES.christmas}
      copy={copy}
      locale={locale}
      token="tok_123"
    />,
  );
  return copy;
}

describe('Christmas photos page', () => {
  beforeEach(() => {
    getEventOrder.mockReset().mockResolvedValue(ready);
    regenerateEventPhoto.mockReset().mockResolvedValue(undefined);
    addEventLooks
      .mockReset()
      .mockResolvedValue({ url: 'https://checkout.example/more' });
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: {
        assign: vi.fn(),
        href: 'https://genfeed.ai/christmas/photos/tok_123',
        search: '',
      },
    });
  });

  it('shows every photo in one grid under the private link', async () => {
    const copy = renderPage();

    expect(
      await screen.findByRole('button', { name: 'Christmas card 1' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Snow globe 3' })).toBeVisible();
    expect(screen.getAllByRole('img')).toHaveLength(6);
    expect(screen.queryByRole('heading', { name: 'Snow globe' })).toBeNull();
    expect(screen.getByText(copy.photos.badge)).toBeVisible();
    expect(getEventOrder).toHaveBeenCalledWith('tok_123');
  });

  it('opens a tapped photo full size, counting across looks', async () => {
    renderPage();
    expect(screen.queryByTestId('viewer')).not.toBeInTheDocument();

    fireEvent.click(
      await screen.findByRole('button', { name: 'Snow globe 2' }),
    );

    expect(screen.getByTestId('viewer')).toHaveTextContent('Snow globe 2');
  });

  it('sells a further pack for any looks and sends the pack and the language to checkout', async () => {
    const copy = renderPage('de');
    fireEvent.click(
      await screen.findByRole('button', { name: copy.photos.addMore }),
    );

    const dialog = await screen.findByRole('dialog');
    // Looks the order already has stay on offer: a pack can repeat them.
    expect(dialog).toHaveTextContent('Weihnachtskarte');
    expect(dialog).toHaveTextContent('Am Kamin');

    fireEvent.click(screen.getByRole('button', { name: /Am Kamin/ }));
    const buttons = screen.getAllByRole('button', {
      name: copy.photos.addMore,
    });
    fireEvent.click(buttons[buttons.length - 1] as HTMLElement);

    await waitFor(() =>
      expect(addEventLooks).toHaveBeenCalledWith(
        'tok_123',
        ['christmas-fireside'],
        3,
        'de',
      ),
    );
  });

  it('says the link has ended when the order is gone', async () => {
    getEventOrder.mockRejectedValue(new EventApiError(404, 'gone'));
    const copy = renderPage();

    expect(
      await screen.findByRole('heading', { name: copy.photos.expiredTitle }),
    ).toBeInTheDocument();
  });

  it('offers a free retry for a failed photo and says why when there is none', async () => {
    const withFailures: EventOrderView = {
      ...ready,
      looks: [
        {
          ...ready.looks[0],
          failed: [
            { canRegenerate: true, id: 'img-1', kind: 'unknown' },
            { canRegenerate: false, id: 'img-2', kind: 'photo' },
            { canRegenerate: false, id: 'img-3', kind: 'unknown' },
          ],
        },
        ready.looks[1],
      ],
    };
    getEventOrder.mockResolvedValue(withFailures);
    const copy = renderPage();

    const retry = await screen.findByRole('button', {
      name: copy.photos.retry,
    });
    expect(
      screen.getAllByRole('button', { name: copy.photos.retry }),
    ).toHaveLength(1);
    expect(screen.getByText(copy.photos.retryBadPhoto)).toBeInTheDocument();
    expect(screen.getByText(copy.photos.retryLimit)).toBeInTheDocument();

    fireEvent.click(retry);
    await waitFor(() =>
      expect(regenerateEventPhoto).toHaveBeenCalledWith('tok_123', 'img-1'),
    );
  });

  it.each([
    { hasFilmOffer: true, images: [image(1), image(2)] },
    { hasFilmOffer: false, images: [] },
  ])(
    'offers a film from a failed order only when it has photos: $hasFilmOffer',
    async ({ hasFilmOffer, images }) => {
      getEventOrder.mockResolvedValue({
        ...ready,
        looks: [
          {
            ...ready.looks[0],
            failed: [{ canRegenerate: true, id: 'img-9', kind: 'unknown' }],
            images,
          },
        ],
        photoCount: images.length,
        status: 'failed',
      });
      const copy = renderPage();

      await screen.findByRole('button', { name: copy.photos.retry });
      expect(screen.queryAllByTestId('film-start')).toHaveLength(
        hasFilmOffer ? 1 : 0,
      );
    },
  );

  it('has no Genfeed account card, and ends with Privacy and Terms links', async () => {
    const copy = renderPage();
    await screen.findByRole('button', { name: copy.photos.download });

    expect(screen.queryByText(/keep them in genfeed/i)).not.toBeInTheDocument();
    expect(
      screen.getByRole('link', { name: copy.footer.terms }),
    ).toHaveAttribute('href', '/terms');
    expect(
      screen.getByRole('link', { name: copy.footer.privacy }),
    ).toHaveAttribute('href', '/privacy');
  });
});
