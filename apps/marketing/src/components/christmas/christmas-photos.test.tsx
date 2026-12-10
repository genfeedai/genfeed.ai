import { EVENT_PAGES } from '@genfeedai/contracts/constants';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { getChristmasCopy } from '@website-src/i18n/copy/christmas';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { EventApiError, type EventOrderView } from './christmas-api';
import ChristmasPhotos from './christmas-photos';

const getEventOrder = vi.fn();
const addEventLooks = vi.fn();
const claimEventOrder = vi.fn();

vi.mock('./christmas-api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./christmas-api')>()),
  addEventLooks: (...args: unknown[]) => addEventLooks(...args),
  claimEventOrder: (...args: unknown[]) => claimEventOrder(...args),
  getEventOrder: (...args: unknown[]) => getEventOrder(...args),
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
      images: [image(1), image(2), image(3)],
      key: 'christmas-card',
      label: 'Christmas card',
    },
    {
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
    addEventLooks
      .mockReset()
      .mockResolvedValue({ url: 'https://checkout.example/more' });
    claimEventOrder.mockReset().mockResolvedValue(null);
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

  it('says "Check your email" with the masked address after "Open in Genfeed"', async () => {
    claimEventOrder.mockResolvedValue({ emailMasked: 'b***@example.com' });
    const copy = renderPage();
    fireEvent.click(
      await screen.findByRole('button', { name: copy.photos.claim }),
    );

    expect(
      await screen.findByText(copy.photos.claimSentTitle),
    ).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('b***@example.com');
    expect(window.location.assign).not.toHaveBeenCalled();
  });

  it('says the link could not be sent and stays on the page when claiming fails', async () => {
    claimEventOrder.mockRejectedValue(new Error('down'));
    const copy = renderPage();
    fireEvent.click(
      await screen.findByRole('button', { name: copy.photos.claim }),
    );

    expect(await screen.findByRole('alert')).toHaveTextContent(
      copy.photos.claimFailed,
    );
    expect(window.location.assign).not.toHaveBeenCalled();
  });

  it('sends "Open in Genfeed" to sign-up with the Christmas tags while claim is not live', async () => {
    const copy = renderPage();
    fireEvent.click(
      await screen.findByRole('button', { name: copy.photos.claim }),
    );

    await waitFor(() => expect(window.location.assign).toHaveBeenCalled());
    const target = new URL(
      (window.location.assign as ReturnType<typeof vi.fn>).mock
        .calls[0]?.[0] as string,
    );
    expect(target.pathname).toContain('sign-up');
    expect(target.searchParams.get('utm_source')).toBe('event-christmas');
  });
});
