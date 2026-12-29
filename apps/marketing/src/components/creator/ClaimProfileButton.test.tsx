// @vitest-environment jsdom

import '@testing-library/jest-dom/vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import ClaimProfileButton from './ClaimProfileButton';

vi.mock('@services/core/environment.service', () => ({
  EnvironmentService: { apiEndpoint: 'https://api.genfeed.ai/v1' },
}));

const CLAIM = 'Claim this profile';

describe('ClaimProfileButton', () => {
  const originalFetch = globalThis.fetch;
  const fetchMock = vi.fn();

  beforeEach(() => {
    fetchMock.mockReset();
    globalThis.fetch = fetchMock as unknown as typeof fetch;
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it('emails the claim link and says where it went', async () => {
    fetchMock.mockResolvedValue(new Response(null, { status: 204 }));

    render(<ClaimProfileButton brandId="brand-1" />);
    fireEvent.click(screen.getByText(CLAIM));

    expect(await screen.findByRole('status')).toHaveTextContent(
      'We emailed the claim link to the address this profile was prepared for',
    );
    expect(fetchMock).toHaveBeenCalledWith(
      'https://api.genfeed.ai/v1/public/brands/brand-1/claim',
      { method: 'POST' },
    );
  });

  it('claims a private link through its own token, without a referrer', async () => {
    fetchMock.mockResolvedValue(new Response(null, { status: 204 }));

    render(<ClaimProfileButton inviteToken="token-1" />);
    fireEvent.click(screen.getByText(CLAIM));

    await screen.findByRole('status');
    expect(fetchMock).toHaveBeenCalledWith(
      'https://api.genfeed.ai/v1/public/previews/token-1/claim',
      { method: 'POST', referrerPolicy: 'no-referrer' },
    );
  });

  it('keeps the button and says so when the email could not be sent', async () => {
    fetchMock.mockResolvedValue(new Response(null, { status: 429 }));

    render(<ClaimProfileButton brandId="brand-1" />);
    fireEvent.click(screen.getByText(CLAIM));

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'We could not send the link',
    );
    expect(screen.getByText(CLAIM)).toBeInTheDocument();
  });
});
