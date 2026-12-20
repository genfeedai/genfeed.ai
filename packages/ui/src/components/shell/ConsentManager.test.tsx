import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import ConsentManager from './ConsentManager';
import { CONSENT_REOPEN_EVENT } from './consent';

const mocks = vi.hoisted(() => ({ isSaaS: vi.fn() }));

vi.mock('@genfeedai/config/deployment', () => ({ isSaaS: mocks.isSaaS }));

const COPY = {
  acceptLabel: 'Accept',
  declineLabel: 'Decline',
  description: 'We use Google tags to measure our ads.',
  privacyHref: '/privacy',
  privacyLabel: 'Privacy',
  title: 'Your privacy choice',
};

function stubRegion(isConsentRequired: boolean) {
  const fetchMock = vi.fn().mockResolvedValue({
    json: async () => ({ isConsentRequired }),
    ok: true,
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

function clearConsentCookie() {
  document.cookie = 'genfeed_consent=; Max-Age=0; Path=/';
}

describe('ConsentManager', () => {
  beforeEach(() => {
    mocks.isSaaS.mockReturnValue(true);
    clearConsentCookie();
    window.gtag = vi.fn();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    clearConsentCookie();
    window.gtag = undefined;
  });

  it('asks a visitor in the consent region, and Accept grants and remembers', async () => {
    const choices: string[] = [];
    window.addEventListener(
      'genfeed:consent:change',
      () => choices.push(document.cookie),
      { once: true },
    );
    stubRegion(true);
    render(<ConsentManager {...COPY} />);

    await userEvent.click(
      await screen.findByRole('button', { name: 'Accept' }),
    );

    expect(choices).toEqual([
      expect.stringContaining('genfeed_consent=granted'),
    ]);
    expect(window.gtag).toHaveBeenCalledWith(
      'consent',
      'update',
      expect.objectContaining({ ad_storage: 'granted' }),
    );
    expect(document.cookie).toContain('genfeed_consent=granted');
    expect(screen.queryByRole('region')).not.toBeInTheDocument();
  });

  it('Decline denies and remembers', async () => {
    stubRegion(true);
    render(<ConsentManager {...COPY} />);

    await userEvent.click(
      await screen.findByRole('button', { name: 'Decline' }),
    );

    expect(window.gtag).toHaveBeenCalledWith(
      'consent',
      'update',
      expect.objectContaining({ ad_storage: 'denied' }),
    );
    expect(document.cookie).toContain('genfeed_consent=denied');
  });

  it('does not ask a visitor outside the consent region', async () => {
    const fetchMock = stubRegion(false);
    render(<ConsentManager {...COPY} />);

    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(screen.queryByText('Your privacy choice')).not.toBeInTheDocument();
  });

  it('does not ask again once an answer is stored', () => {
    document.cookie = 'genfeed_consent=denied; Path=/';
    const fetchMock = stubRegion(true);
    render(<ConsentManager {...COPY} />);

    expect(fetchMock).not.toHaveBeenCalled();
    expect(screen.queryByText('Your privacy choice')).not.toBeInTheDocument();
  });

  it('asks inside the place a shell keeps for it, over nothing else', async () => {
    stubRegion(true);
    const slot = document.createElement('div');
    document.body.append(slot);
    const { rerender } = render(<ConsentManager {...COPY} slot={slot} />);

    const bar = await screen.findByRole('region');
    expect(slot).toContainElement(bar);
    expect(bar).not.toHaveClass('fixed');

    rerender(<ConsentManager {...COPY} slot={null} />);
    expect(slot).toBeEmptyDOMElement();
    expect(screen.getByRole('region')).toHaveClass('fixed');
    slot.remove();
  });

  it('shows the banner again when the footer asks to reopen it', async () => {
    document.cookie = 'genfeed_consent=granted; Path=/';
    render(<ConsentManager {...COPY} />);

    window.dispatchEvent(new Event(CONSENT_REOPEN_EVENT));

    expect(await screen.findByText('Your privacy choice')).toBeInTheDocument();
  });

  it('shows nothing and makes no request on self-hosted and desktop builds', () => {
    mocks.isSaaS.mockReturnValue(false);
    const fetchMock = stubRegion(true);
    render(<ConsentManager {...COPY} />);

    expect(fetchMock).not.toHaveBeenCalled();
    expect(screen.queryByText('Your privacy choice')).not.toBeInTheDocument();
  });
});
