import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import Page from './page';

vi.mock('@/features/ads/AdsScope', () => ({
  default: () => <p>Choose a brand</p>,
}));
vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('not found');
  },
}));
afterEach(cleanup);

const open = (segments: string[]) =>
  Page({
    params: Promise.resolve({ orgSlug: 'acme', segments }),
    searchParams: Promise.resolve({}),
  });

describe('Organization ads entry', () => {
  it.each([
    { segments: [] },
    { segments: ['accounts'] },
    { segments: ['campaigns'] },
    { segments: ['create'] },
    { segments: ['creatives'] },
    { segments: ['overview'] },
    { segments: ['recommendations'] },
  ])('asks for a brand at $segments', async ({ segments }) => {
    render(await open(segments));
    expect(screen.getByText('Choose a brand')).toBeDefined();
  });

  it.each([{ segments: ['unknown'] }, { segments: ['campaigns', 'one'] }])(
    'rejects $segments',
    async ({ segments }) => {
      await expect(open(segments)).rejects.toThrow('not found');
    },
  );
});
