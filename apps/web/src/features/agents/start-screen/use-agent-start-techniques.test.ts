// @vitest-environment jsdom

import { MediaType } from '@genfeedai/contracts';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderHook, waitFor } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useAgentStartTechniques } from './use-agent-start-techniques';

const example = (id: string) => ({
  category: 'content',
  description: id,
  exampleOutput: {
    mediaType: MediaType.IMAGE,
    url: `https://cdn.test/${id}.webp`,
  },
  id,
  name: id,
});

vi.mock('@hooks/auth/use-authed-query/use-authed-query', async () => {
  const { useQuery } = await import('@tanstack/react-query');
  return {
    useAuthedQuery: ({
      queryFn,
      queryKey,
    }: {
      queryFn: (service: unknown) => Promise<unknown>;
      queryKey: unknown[];
    }) =>
      useQuery({
        queryFn: () =>
          queryFn({
            listTemplates: async () => [example('works'), example('broken')],
          }),
        queryKey,
      }),
  };
});

class FakeImage {
  naturalHeight = 675;
  naturalWidth = 1200;
  onerror: (() => void) | null = null;
  onload: (() => void) | null = null;

  set src(url: string) {
    queueMicrotask(() =>
      url.includes('broken') ? this.onerror?.() : this.onload?.(),
    );
  }
}

beforeEach(() => {
  vi.stubGlobal('Image', FakeImage);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

it('gives an example output its own shape and leaves out a broken one', async () => {
  const client = new QueryClient();
  const { result } = renderHook(() => useAgentStartTechniques(), {
    wrapper: ({ children }: { children: ReactNode }) =>
      createElement(QueryClientProvider, { client }, children),
  });

  await waitFor(() => expect(result.current).not.toHaveLength(0));
  expect(
    result.current.map(({ aspectRatio, template }) => [
      template.id,
      aspectRatio,
    ]),
  ).toEqual([['works', '1200 / 675']]);
});
