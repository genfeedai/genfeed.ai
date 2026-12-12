import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import Page from './page';

vi.mock('@/features/newsletter/NewsletterScope', () => ({
  default: () => <p>Select a newsletter brand</p>,
}));
afterEach(cleanup);

vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('not found');
  },
}));
describe('Organization newsletter entry', () => {
  it.each([
    [],
    ['issues'],
    ['write'],
    ['subscribers'],
    ['analytics'],
    ['settings'],
    ['issues', 'saved-issue'],
  ])(
    'leaves %s behind the shared brand gate',
    async (...segments: string[]) => {
      render(
        await Page({
          params: Promise.resolve({ orgSlug: 'acme', segments }),
          searchParams: Promise.resolve({}),
        }),
      );
      expect(screen.getByText('Select a newsletter brand')).toBeDefined();
    },
  );
  it('rejects unknown pages instead of mounting an unrelated brand feature', async () => {
    await expect(
      Page({
        params: Promise.resolve({ orgSlug: 'acme', segments: ['unknown'] }),
        searchParams: Promise.resolve({}),
      }),
    ).rejects.toThrow('not found');
  });
});
