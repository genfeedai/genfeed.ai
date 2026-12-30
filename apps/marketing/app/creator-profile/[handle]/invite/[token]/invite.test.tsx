// @vitest-environment jsdom

import '@testing-library/jest-dom/vitest';
import { hasPrivatePath } from '@genfeedai/helpers/security/private-path.helper';
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import type { ComponentProps } from 'react';
import { renderToString } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GET as getMarkdown } from './markdown/route';
import InvitePage, { metadata } from './page';

const TOKEN = 'a'.repeat(43);
const HANDLE = 'northwind';
const API = 'https://api.genfeed.ai/v1/public/previews';

vi.mock('@services/core/environment.service', () => ({
  EnvironmentService: {
    apiEndpoint: 'https://api.genfeed.ai/v1',
    apps: { website: 'https://genfeed.ai' },
  },
}));

const requestHeaders = vi.hoisted(() => new Headers());

vi.mock('next/headers', () => ({
  headers: async () => requestHeaders,
}));

vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('NEXT_NOT_FOUND');
  },
}));

type MockImageProps = ComponentProps<'img'> & {
  fill?: boolean;
  priority?: boolean;
  unoptimized?: boolean;
};

vi.mock('next/image', () => ({
  default: ({
    fill: _fill,
    priority: _priority,
    unoptimized: _unoptimized,
    ...props
  }: MockImageProps) => <img {...props} alt={props.alt ?? ''} />,
}));

function inviteDocument(isClaimable = true) {
  return {
    data: {
      attributes: {
        brand: {
          audience: ['Freelancers'],
          description: 'Invoices that take a minute.',
          name: 'Northwind',
          tone: 'Warm, plain-spoken',
        },
        expiresAt: '2026-11-16T10:00:00.000Z',
        handle: HANDLE,
        isClaimable,
        items: [
          {
            id: 'item-1',
            media: [
              { kind: 'image', url: 'https://media.test/one.png?sig=1' },
              { kind: 'image', url: 'https://media.test/two.png?sig=1' },
            ],
            platform: 'instagram',
            replies: [],
            text: 'Invoices should take a minute.',
          },
          {
            id: 'item-2',
            media: [],
            platform: 'twitter',
            replies: [{ media: [], text: 'And here is the reply.' }],
            text: 'A thread opens here.',
          },
          {
            id: 'item-3',
            media: [],
            platform: null,
            replies: [],
            text: 'No network chosen yet.',
          },
        ],
      },
      id: 'preview',
      type: 'public-content-preview',
    },
  };
}

const params = (handle = HANDLE, token = TOKEN) => ({
  params: Promise.resolve({ handle, token }),
});

describe('the private link page', () => {
  const originalFetch = globalThis.fetch;
  const fetchMock = vi.fn();
  let status = 200;
  let isClaimable = true;

  beforeEach(() => {
    status = 200;
    isClaimable = true;
    fetchMock.mockReset();
    fetchMock.mockImplementation(async (url: string) =>
      url.endsWith(TOKEN)
        ? new Response(JSON.stringify(inviteDocument(isClaimable)), { status })
        : new Response(null, { status: 204 }),
    );
    globalThis.fetch = fetchMock as unknown as typeof fetch;
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it('sends every draft, who it is for and how to claim in the server HTML', async () => {
    const html = renderToString(await InvitePage(params()));

    for (const words of [
      'Prepared by Genfeed for Northwind. Nothing here has been published.',
      'Invoices should take a minute.',
      'A thread opens here.',
      'And here is the reply.',
      'https://media.test/one.png?sig=1',
      'https://media.test/two.png?sig=1',
      'Warm, plain-spoken',
      'Claim this profile',
      'only that address can claim it',
    ])
      expect(html).toContain(words);
    expect(fetchMock).toHaveBeenCalledExactlyOnceWith(`${API}/${TOKEN}`, {
      cache: 'no-store',
    });
  });

  it('calls a draft with no network a post, on the page and in Markdown', async () => {
    render(await InvitePage(params()));
    const markdown = await (
      await getMarkdown(new Request('https://x'), params())
    ).text();

    const card = screen.getByRole('article', { name: 'Post draft' });
    expect(card).toBeVisible();
    // "@handle on <network>" is only said when there is a network.
    expect(within(card).queryByText(/^@\S+ on/)).not.toBeInTheDocument();
    expect(
      within(
        screen.getByRole('article', { name: 'Instagram draft' }),
      ).getByText(/^@\S+ on Instagram$/),
    ).toBeInTheDocument();
    expect(markdown).toContain('### 3. Post draft');
  });

  it('counts the visit and claims only from the browser', async () => {
    render(await InvitePage(params()));
    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        `${API}/${TOKEN}/views`,
        expect.objectContaining({
          method: 'POST',
          referrerPolicy: 'no-referrer',
        }),
      ),
    );
    expect(fetchMock).not.toHaveBeenCalledWith(
      `${API}/${TOKEN}/claim`,
      expect.anything(),
    );

    fireEvent.click(screen.getByRole('button', { name: 'Claim this profile' }));

    expect(await screen.findByText(/Check your inbox/)).toBeVisible();
    expect(fetchMock).toHaveBeenCalledWith(`${API}/${TOKEN}/claim`, {
      method: 'POST',
      referrerPolicy: 'no-referrer',
    });
  });

  it('shows no claim button while claiming is not open', async () => {
    isClaimable = false;
    render(await InvitePage(params()));

    expect(
      screen.queryByRole('button', { name: 'Claim this profile' }),
    ).not.toBeInTheDocument();
    expect(screen.getByText(/Claiming is not open yet/)).toBeVisible();
  });

  it('answers a dead link, a wrong handle and a malformed token alike', async () => {
    await expect(InvitePage(params('someone-else'))).rejects.toThrow(
      'NEXT_NOT_FOUND',
    );
    await expect(InvitePage(params(HANDLE, 'short'))).rejects.toThrow(
      'NEXT_NOT_FOUND',
    );
    status = 404;
    await expect(InvitePage(params())).rejects.toThrow('NEXT_NOT_FOUND');

    const bodies = await Promise.all(
      [params(), params('someone-else'), params(HANDLE, 'short')].map(
        async (route) => {
          const response = await getMarkdown(new Request('https://x'), route);
          return `${response.status} ${await response.text()}`;
        },
      ),
    );
    expect(new Set(bodies)).toEqual(new Set(['404 Page not found\n']));
  });

  it('keeps a failed read apart from a dead link, without naming the token', async () => {
    status = 500;

    const failure = await InvitePage(params()).catch((error: Error) => error);

    expect(failure).toBeInstanceOf(Error);
    expect((failure as Error).message).toBe('Private page read failed (500)');
  });

  it('names no brand in the head, and asks not to be indexed or referred', () => {
    expect(metadata.robots).toMatchObject({ follow: false, index: false });
    expect(metadata.referrer).toBe('no-referrer');
    expect(JSON.stringify(metadata)).not.toMatch(/northwind/i);
    expect(metadata.title).toBe('Private page | Genfeed');
  });

  it('names the reader to the API, so readers do not share one limit', async () => {
    vi.stubEnv('GENFEEDAI_REVALIDATE_TOKEN', 'shared-secret');
    requestHeaders.set('x-forwarded-for', '203.0.113.7');

    await getMarkdown(new Request('https://x'), params());

    expect(fetchMock).toHaveBeenCalledWith(`${API}/${TOKEN}`, {
      cache: 'no-store',
      headers: {
        'x-genfeed-visitor-ip': '203.0.113.7',
        'x-genfeed-website-token': 'shared-secret',
      },
    });
    requestHeaders.delete('x-forwarded-for');
    vi.unstubAllEnvs();
  });

  it('serves the same words as Markdown, privately', async () => {
    const response = await getMarkdown(new Request('https://x'), params());
    const markdown = await response.text();

    expect(response.headers.get('content-type')).toBe(
      'text/markdown; charset=utf-8',
    );
    expect(response.headers.get('cache-control')).toContain('no-store');
    expect(response.headers.get('x-robots-tag')).toContain('noindex');
    expect(response.headers.get('referrer-policy')).toBe('no-referrer');
    for (const words of [
      'Prepared by Genfeed for Northwind. Nothing here has been published.',
      'Invoices should take a minute.',
      'And here is the reply.',
      '<https://media.test/two.png?sig=1>',
      '## How to claim',
      `Page: <https://genfeed.ai/@${HANDLE}/invite/${TOKEN}>`,
    ])
      expect(markdown).toContain(words);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('keeps the token out of analytics on every address of the link', () => {
    for (const path of [
      `/@${HANDLE}/invite/${TOKEN}`,
      `/@${HANDLE}/invite/${TOKEN}.md`,
      `/creator-profile/${HANDLE}/invite/${TOKEN}`,
      `${API}/${TOKEN}/claim`,
    ])
      expect(hasPrivatePath(path)).toBe(true);
    expect(hasPrivatePath(`/@${HANDLE}`)).toBe(false);
  });
});
