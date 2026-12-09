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

  it('takes a photo, the looks and an email to Stripe Checkout, sending the ad tags and language', async () => {
    const copy = renderFlow('fr');
    fireEvent.click(screen.getByRole('button', { name: copy.hero.cta }));

    const next = screen.getByRole('button', { name: copy.upload.next });
    expect(next).toBeDisabled();

    choosePhoto(new File(['x'], 'me.jpg', { type: 'image/jpeg' }));
    await waitFor(() => expect(next).toBeEnabled());
    expect(uploadEventPhoto).toHaveBeenCalledTimes(1);

    fireEvent.click(next);
    // The first three looks are picked: $5 + 2 x $2.
    const toCheckout = await screen.findByRole('button', {
      name: new RegExp(`${copy.looksStep.continue}.*\\$9`),
    });
    fireEvent.click(toCheckout);

    fireEvent.change(await screen.findByLabelText(copy.checkout.emailLabel), {
      target: { value: ' buyer@example.com ' },
    });
    fireEvent.click(screen.getByRole('button', { name: /9/ }));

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
      slug: 'christmas',
      uploadId: 'up-1',
    });
  });

  it('refuses a file that is not a photo before uploading it', () => {
    const copy = renderFlow();
    fireEvent.click(screen.getByRole('button', { name: copy.hero.cta }));

    choosePhoto(new File(['x'], 'notes.pdf', { type: 'application/pdf' }));

    expect(screen.getByRole('alert')).toHaveTextContent(copy.upload.badType);
    expect(uploadEventPhoto).not.toHaveBeenCalled();
  });

  it('asks for an email before paying', async () => {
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

    fireEvent.change(await screen.findByLabelText(copy.checkout.emailLabel), {
      target: { value: 'not-an-email' },
    });
    fireEvent.click(screen.getByRole('button', { name: /5|9/ }));

    expect(await screen.findByRole('alert')).toHaveTextContent(
      copy.checkout.emailError,
    );
    expect(startEventCheckout).not.toHaveBeenCalled();
  });
});
