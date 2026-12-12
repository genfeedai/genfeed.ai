// @vitest-environment jsdom

import '@testing-library/jest-dom/vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import ClaimProfileButton from './ClaimProfileButton';

vi.mock('@services/core/environment.service', () => ({
  EnvironmentService: { apiEndpoint: 'https://api.genfeed.ai/v1' },
}));

const CLAIM = 'Claim this profile';

function answerClaim({
  isClaimable = true,
  claimStatus = 204,
}: {
  isClaimable?: boolean;
  claimStatus?: number;
} = {}) {
  const posted: string[] = [];
  const handler = async (url: string, init?: RequestInit) => {
    if (init?.method === 'POST') {
      posted.push(url);
      return new Response(null, { status: claimStatus });
    }
    return new Response(JSON.stringify({ data: { isClaimable } }), {
      status: 200,
    });
  };
  return { handler, posted };
}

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

  it('shows nothing on a profile that is not waiting to be claimed', async () => {
    const { handler } = answerClaim({ isClaimable: false });
    fetchMock.mockImplementation(handler);

    render(<ClaimProfileButton brandId="brand-1" />);

    await vi.waitFor(() => expect(fetchMock.mock.calls.length).toBe(1));
    expect(screen.queryByText(CLAIM)).not.toBeInTheDocument();
  });

  it('emails the claim link and says where it went', async () => {
    const { handler, posted } = answerClaim();
    fetchMock.mockImplementation(handler);

    render(<ClaimProfileButton brandId="brand-1" />);
    fireEvent.click(await screen.findByText(CLAIM));

    expect(await screen.findByRole('status')).toHaveTextContent(
      'We emailed the claim link to the address this profile was prepared for',
    );
    expect(posted).toEqual([
      'https://api.genfeed.ai/v1/public/brands/brand-1/claim',
    ]);
  });

  it('keeps the button and says so when the email could not be sent', async () => {
    const { handler } = answerClaim({ claimStatus: 429 });
    fetchMock.mockImplementation(handler);

    render(<ClaimProfileButton brandId="brand-1" />);
    fireEvent.click(await screen.findByText(CLAIM));

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'We could not send the link',
    );
    expect(screen.getByText(CLAIM)).toBeInTheDocument();
  });
});
