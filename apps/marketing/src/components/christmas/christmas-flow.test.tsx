import { EVENT_PAGES } from '@genfeedai/contracts/constants';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { getChristmasCopy } from '@website-src/i18n/copy/christmas';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ChristmasFlowProvider } from './christmas-flow';
import { OpenChristmasFlowButton } from './christmas-flow-buttons';

const uploadEventPhoto = vi.fn();
const startEventCheckout = vi.fn();

vi.mock('./christmas-api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./christmas-api')>()),
  startEventCheckout: (...args: unknown[]) => startEventCheckout(...args),
  uploadEventPhoto: (...args: unknown[]) => uploadEventPhoto(...args),
}));

const assign = vi.fn();

function renderFlow(locale: 'en' | 'fr' = 'en') {
  const copy = getChristmasCopy(locale);
  render(
    <ChristmasFlowProvider
      config={EVENT_PAGES.christmas}
      copy={copy}
      locale={locale}
    >
      <OpenChristmasFlowButton>{copy.hero.cta}</OpenChristmasFlowButton>
    </ChristmasFlowProvider>,
  );
  return copy;
}

function choosePhoto(file: File) {
  const input = screen.getByTestId('christmas-photo-input');
  fireEvent.change(input, { target: { files: [file] } });
}

describe('Christmas upload flow', () => {
  beforeEach(() => {
    uploadEventPhoto.mockReset().mockResolvedValue({ uploadId: 'up-1' });
    startEventCheckout
      .mockReset()
      .mockResolvedValue({ url: 'https://checkout.example/session' });
    assign.mockReset();
    vi.stubGlobal(
      'URL',
      Object.assign(URL, {
        createObjectURL: () => 'blob:preview',
        revokeObjectURL: () => undefined,
      }),
    );
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: {
        assign,
        href: 'https://genfeed.ai/christmas?utm_source=meta&gclid=G1',
        search: '?utm_source=meta&gclid=G1',
      },
    });
  });

  it('offers a camera and a library choice that take images only', () => {
    const copy = renderFlow();
    fireEvent.click(screen.getByRole('button', { name: copy.hero.cta }));

    expect(
      screen.getByRole('button', { name: copy.upload.camera }),
    ).toBeVisible();
    expect(
      screen.getByRole('button', { name: copy.upload.choose }),
    ).toBeVisible();
    for (const id of ['christmas-camera-input', 'christmas-photo-input']) {
      expect(screen.getByTestId(id)).toHaveAttribute(
        'accept',
        'image/jpeg,image/png,image/webp',
      );
    }
    expect(screen.getByTestId('christmas-camera-input')).toHaveAttribute(
      'capture',
      'user',
    );
  });

  it('uploads a photo taken with the camera', async () => {
    const copy = renderFlow();
    fireEvent.click(screen.getByRole('button', { name: copy.hero.cta }));
    fireEvent.change(screen.getByTestId('christmas-camera-input'), {
      target: {
        files: [new File(['x'], 'cam.jpg', { type: 'image/jpeg' })],
      },
    });
    await waitFor(() => expect(uploadEventPhoto).toHaveBeenCalledTimes(1));
  });

  it('takes a photo, the looks and an email to Stripe Checkout, sending the ad tags and language', async () => {
    const copy = renderFlow('fr');
    fireEvent.click(screen.getByRole('button', { name: copy.hero.cta }));

    const next = screen.getByRole('button', { name: copy.upload.next });
    expect(next).toBeDisabled();

    choosePhoto(new File(['x'], 'me.jpg', { type: 'image/jpeg' }));
    await waitFor(() => expect(next).toBeEnabled());
    expect(uploadEventPhoto).toHaveBeenCalledTimes(1);

    fireEvent.click(next);
    // The 3-photo pack is chosen first, with the first three looks: $4.99.
    const toCheckout = await screen.findByRole('button', {
      name: new RegExp(`${copy.looksStep.continue}.*(?:4,99|\\$4\\.99)`),
    });
    fireEvent.click(toCheckout);

    fireEvent.change(await screen.findByLabelText(copy.checkout.emailLabel), {
      target: { value: ' buyer@example.com ' },
    });
    fireEvent.click(screen.getByRole('button', { name: /4,99/ }));

    await waitFor(() =>
      expect(assign).toHaveBeenCalledWith('https://checkout.example/session'),
    );
    expect(startEventCheckout).toHaveBeenCalledWith({
      attribution: {
        gclid: 'G1',
        landingUrl: 'https://genfeed.ai/christmas?utm_source=meta&gclid=G1',
        utmSource: 'meta',
      },
      email: 'buyer@example.com',
      locale: 'fr',
      lookKeys: [
        'christmas-card',
        'christmas-fireside',
        'christmas-santa-hat-selfie',
      ],
      photos: 3,
      slug: 'christmas',
      uploadId: 'up-1',
    });
  });

  it('sells a pack of photos and lets it cover no more looks than it has photos', async () => {
    const copy = renderFlow();
    fireEvent.click(screen.getByRole('button', { name: copy.hero.cta }));
    choosePhoto(new File(['x'], 'me.png', { type: 'image/png' }));
    const next = screen.getByRole('button', { name: copy.upload.next });
    await waitFor(() => expect(next).toBeEnabled());
    fireEvent.click(next);

    const packs = await screen.findAllByRole('radio');
    expect(packs.map((pack) => pack.textContent)).toEqual([
      expect.stringContaining('1 photo'),
      expect.stringContaining('3 photos'),
      expect.stringContaining('10 photos'),
    ]);
    expect(screen.getByText(copy.looksStep.popular)).toBeVisible();

    // One photo covers one look: the three picked looks drop to one.
    fireEvent.click(packs[0] as HTMLElement);
    expect(
      await screen.findByRole('button', {
        name: new RegExp(`${copy.looksStep.continue}.*\\$2\\.99`),
      }),
    ).toBeVisible();
    expect(screen.getAllByRole('button', { pressed: true })).toHaveLength(1);

    // Ten photos cover up to six looks, at $7.99.
    fireEvent.click(packs[2] as HTMLElement);
    expect(
      await screen.findByRole('button', {
        name: new RegExp(`${copy.looksStep.continue}.*\\$7\\.99`),
      }),
    ).toBeVisible();
  });

  it('refuses a file that is not a photo before uploading it', async () => {
    const copy = renderFlow();
    fireEvent.click(screen.getByRole('button', { name: copy.hero.cta }));

    choosePhoto(new File(['x'], 'notes.pdf', { type: 'application/pdf' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(
      copy.upload.badType,
    );
    expect(uploadEventPhoto).not.toHaveBeenCalled();
  });

  it('keeps Pay off until there is a valid email', async () => {
    const copy = renderFlow();
    fireEvent.click(screen.getByRole('button', { name: copy.hero.cta }));
    choosePhoto(new File(['x'], 'me.png', { type: 'image/png' }));
    const next = screen.getByRole('button', { name: copy.upload.next });
    await waitFor(() => expect(next).toBeEnabled());
    fireEvent.click(next);
    fireEvent.click(
      await screen.findByRole('button', {
        name: new RegExp(copy.looksStep.continue),
      }),
    );

    const email = await screen.findByLabelText(copy.checkout.emailLabel);
    const pay = screen.getByRole('button', { name: /4\.99/ });
    expect(pay).toBeDisabled();

    fireEvent.change(email, { target: { value: 'not-an-email' } });
    expect(pay).toBeDisabled();

    fireEvent.change(email, { target: { value: 'me@example.com' } });
    expect(pay).toBeEnabled();
    expect(startEventCheckout).not.toHaveBeenCalled();
  });
});
