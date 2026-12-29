import { AsyncLocalStorage } from 'node:async_hooks';
import { render, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { CreatorProfile } from './creator-view';
import CreatorProfilePage, { generateMetadata } from './page';

const request = new AsyncLocalStorage<{
  signedIn: boolean;
  memo: Map<symbol, Map<string, unknown>>;
  reads: string[];
}>();

// jsdom uses client React. Give each cached loader its own memo per server
// request, including promises still pending when the page and metadata race.
vi.mock('react', async (importOriginal) => ({
  ...(await importOriginal<typeof import('react')>()),
  cache: (load: (...args: unknown[]) => unknown) => {
    const id = Symbol();
    return (...args: unknown[]) => {
      const memo = request.getStore()?.memo;
      const [key] = args;
      if (!memo || args.length !== 1 || typeof key !== 'string')
        return load(...args);
      const entries = memo.get(id) ?? new Map<string, unknown>();
      memo.set(id, entries);
      if (!entries.has(key)) entries.set(key, load(...args));
      return entries.get(key);
    };
  },
}));

vi.mock('@data/profile-claim', () => ({
  fetchProfileClaimable: async () => false,
}));
vi.mock('@data/public-views', () => ({ trackPublicView: async () => null }));

// Exercise PublicService down to its HTTP boundary. Different totals make
// cross-request reuse visible even for two visitors opening the same handle.
vi.mock('@services/core/interceptor.service', () => ({
  HTTPBaseService: class {
    instance = {
      async get(
        path: string,
        options?: { params: { slug?: string; brand?: string; limit?: number } },
      ) {
        const { slug, brand, limit } = options?.params ?? {};
        if (path === 'brands/slug') {
          return {
            data: {
              data: {
                type: 'brands',
                id: slug,
                attributes: {
                  label: slug,
                  slug,
                  organizationId: slug === 'gamma' ? 'org-2' : 'org-1',
                },
              },
            },
          };
        }
        if (path.startsWith('brands/')) return { data: { data: null } };
        const scope = request.getStore();
        if (limit === 1) scope?.reads.push(`${brand}/${path}`);
        const posts =
          brand === 'alpha'
            ? scope?.signedIn
              ? 7
              : 3
            : brand === 'gamma'
              ? 11
              : 0;
        const total = path === 'posts' ? posts : 0;
        return { data: { data: [], links: { pagination: { total } } } };
      },
    };
  },
}));

async function renderProfile(handle: string) {
  const props = { params: Promise.resolve({ handle }) };
  const [metadata, body] = await Promise.all([
    generateMetadata(props),
    CreatorProfilePage(props).then((element) => CreatorProfile(element.props)),
  ]);
  const { container } = render(body);
  return { metadata, view: within(container) };
}

describe('creator profile count requests', () => {
  it('shares each count with metadata and isolates brands, organizations and concurrent visitors', async () => {
    await Promise.all(
      [true, false].map((signedIn) => {
        const reads: string[] = [];
        return request.run({ memo: new Map(), reads, signedIn }, async () => {
          const alpha = await renderProfile('alpha');
          const beta = await renderProfile('beta');
          const gamma = await renderProfile('gamma');

          expect(alpha.metadata.robots).toBeUndefined();
          expect(
            alpha.view.getByRole('link', {
              name: signedIn ? 'See all 7 posts' : 'See all 3 posts',
            }),
          ).toHaveAttribute('href', '/@alpha/posts');
          expect(beta.metadata.robots).toEqual({ follow: true, index: false });
          expect(beta.view.getByText('Nothing here yet')).toBeVisible();
          expect(
            gamma.view.getByRole('link', { name: 'See all 11 posts' }),
          ).toHaveAttribute('href', '/@gamma/posts');
          expect(reads.sort()).toEqual(
            ['alpha', 'beta', 'gamma'].flatMap((brand) =>
              ['articles', 'images', 'posts', 'videos'].map(
                (kind) => `${brand}/${kind}`,
              ),
            ),
          );
        });
      }),
    );
  });
});
