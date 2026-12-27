import { describe, expect, it } from 'vitest';
import { buildReviewHref, readReviewAddress } from './useReviewAddress';

const BASE = '/acme/main/publishing/approvals';

function read(href: string) {
  const url = new URL(href, 'https://app.example');
  return readReviewAddress(url.pathname, url.searchParams);
}

/** Reads an address and writes it back, as every change on the page does. */
function roundTrip(href: string) {
  const url = new URL(href, 'https://app.example');
  return buildReviewHref(url.pathname, url.searchParams, read(href));
}

describe('review address', () => {
  it('opens on the drafts to decide, one by one', () => {
    expect(read(BASE)).toEqual({
      turboRunId: null,
      filters: ['ready'],
      piece: null,
      view: 'one',
    });
  });

  it('reads a draft link without limiting the queue to its batch', () => {
    expect(read(`${BASE}/run-1/item-1`)).toMatchObject({
      turboRunId: null,
      piece: { id: 'item-1', kind: 'draft', turboRunId: 'run-1' },
    });
  });

  it('reads an address that names only a batch as a batch filter', () => {
    expect(read(`${BASE}/run-1`)).toMatchObject({
      turboRunId: 'run-1',
      piece: null,
    });
  });

  it('reads an approval link with its reserved characters', () => {
    expect(read(`${BASE}?approval=mcp_approval%3Aapr-1`).piece).toEqual({
      id: 'mcp_approval:apr-1',
      kind: 'request',
      turboRunId: null,
    });
  });

  it.each([
    BASE,
    `${BASE}/run-1/item-1`,
    `${BASE}/run-1/item-1?batch=run-1&view=all`,
    `${BASE}?approval=mcp_approval%3Aapr-1`,
    `${BASE}?filter=all`,
    `${BASE}?item=item-1`,
  ])('writes %s back unchanged', (href) => {
    expect(roundTrip(href)).toBe(href);
  });

  it('keeps parameters it does not own', () => {
    expect(roundTrip(`${BASE}?ref=mail`)).toBe(`${BASE}?ref=mail`);
  });
});
