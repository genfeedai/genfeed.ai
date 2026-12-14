import { requestOrganizationGate } from '@genfeedai/services/core/interceptor.service';
import { useAuthedQuery } from '@hooks/auth/use-authed-query/use-authed-query';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const identity = vi.hoisted(() => ({
  current: {
    getToken: async () => 'token-a' as string | null,
    orgId: 'org-a' as string | null,
    sessionId: 'session-a',
    userId: 'user-a' as string | null,
  },
}));

vi.mock('@hooks/auth/use-auth-identity/use-auth-identity', () => ({
  useAuthIdentity: () => identity.current,
}));

interface ReportService {
  token: string;
  read: (signal: AbortSignal) => Promise<string[]>;
}

function reportService(rows: string[]) {
  return (token: string): ReportService => ({
    read: async () => rows.map((row) => `${row}:${token}`),
    token,
  });
}

let activeClient: QueryClient;

function QueryTestWrapper({ children }: { children: ReactNode }) {
  return (
    <QueryClientProvider client={activeClient}>{children}</QueryClientProvider>
  );
}

function wrapperFor(client: QueryClient) {
  activeClient = client;
  return QueryTestWrapper;
}

function useReport(rows: string[], enabled = true, refreshKey = 0) {
  return useAuthedQuery({
    enabled,
    queryFn: (service: ReportService, signal) => service.read(signal),
    queryKey: ['report', 'brand-1'],
    refreshKey,
    service: reportService(rows),
  });
}

/** Records what the hook returned on its very first render. */
function firstRenderOf<T>(read: () => T, client: QueryClient) {
  const renders: T[] = [];
  const view = renderHook(
    () => {
      const value = read();
      renders.push(value);
      return value;
    },
    { wrapper: wrapperFor(client) },
  );
  return { first: renders[0], view };
}

describe('useAuthedQuery', () => {
  let client: QueryClient;

  beforeEach(() => {
    client = new QueryClient({
      defaultOptions: { queries: { gcTime: 60_000, retry: false } },
    });
    identity.current = {
      getToken: async () => 'token-a',
      orgId: 'org-a',
      sessionId: 'session-a',
      userId: 'user-a',
    };
  });

  it.each(['org-b', null, 'org-a'] as const)(
    'drops a pending token read when another tab clears the confirmed scope then selects %s',
    async (next) => {
      requestOrganizationGate.setConfirmed('org-a');
      const started = Promise.withResolvers<void>();
      const token = Promise.withResolvers<string>();
      identity.current.getToken = () => {
        started.resolve();
        return token.promise;
      };
      const reads: string[] = [];
      const view = renderHook(
        () =>
          useAuthedQuery({
            queryKey: ['catalog'],
            service: (value) => value,
            queryFn: async (value) => {
              reads.push(value);
              return 'stale rows';
            },
            retry: 1,
            retryDelay: 0,
          }),
        { wrapper: wrapperFor(client) },
      );
      try {
        await started.promise;
        requestOrganizationGate.setUnscoped();
        if (next) requestOrganizationGate.setConfirmed(next);
        token.resolve('superseded');
        await new Promise((resolve) => setImmediate(resolve));
        await waitFor(() => expect(client.isFetching()).toBe(0));
        expect(reads).toEqual([]);
        expect(view.result.current.data).toBeUndefined();
        expect(view.result.current.error).toBeNull();
      } finally {
        view.unmount();
        requestOrganizationGate.setUnscoped();
      }
    },
  );

  it('does not refetch a stale viewer key after the gate already switched', async () => {
    requestOrganizationGate.setConfirmed('org-a');
    const reads: string[] = [];
    const view = renderHook(
      () =>
        useAuthedQuery({
          queryKey: ['catalog'],
          service: (value) => value,
          queryFn: async (value) => {
            reads.push(value);
            return 'rows';
          },
        }),
      { wrapper: wrapperFor(client) },
    );
    try {
      await waitFor(() => expect(view.result.current.data).toBe('rows'));
      requestOrganizationGate.setConfirmed('org-b');
      await view.result.current.refetch();
      expect(reads).toEqual(['token-a']);
    } finally {
      view.unmount();
      requestOrganizationGate.setUnscoped();
    }
  });

  it('does not carry an unscoped token request into a newly routed organization', async () => {
    const started = Promise.withResolvers<void>();
    const token = Promise.withResolvers<string>();
    identity.current.orgId = null;
    identity.current.getToken = () => {
      started.resolve();
      return token.promise;
    };
    const reads: string[] = [];
    const view = renderHook(
      () =>
        useAuthedQuery({
          queryKey: ['post'],
          service: (value) => value,
          queryFn: async (value) => {
            reads.push(value);
            return 'rows';
          },
        }),
      { wrapper: wrapperFor(client) },
    );
    try {
      await started.promise;
      requestOrganizationGate.setConfirmed('org-b');
      token.resolve('unscoped');
      await new Promise((resolve) => setImmediate(resolve));
      await waitFor(() => expect(client.isFetching()).toBe(0));
      expect(reads).toEqual([]);
    } finally {
      view.unmount();
      requestOrganizationGate.setUnscoped();
    }
  });

  it('lets a confirmed deep link read and cancels its in-flight request on a switch', async () => {
    requestOrganizationGate.setProvisional('org-a', 'user-a');
    const started = Promise.withResolvers<AbortSignal>();
    const response = Promise.withResolvers<string>();
    const view = renderHook(
      () =>
        useAuthedQuery({
          queryKey: ['post'],
          service: (value) => value,
          queryFn: async (_, signal) => {
            started.resolve(signal);
            return response.promise;
          },
        }),
      { wrapper: wrapperFor(client) },
    );
    try {
      requestOrganizationGate.setConfirmed('org-a');
      const signal = await started.promise;
      requestOrganizationGate.setConfirmed('org-a');
      expect(signal.aborted).toBe(false);
      requestOrganizationGate.setConfirmed('org-b');
      expect(signal.aborted).toBe(true);
      response.resolve('stale post');
      await waitFor(() => expect(client.isFetching()).toBe(0));
      expect(view.result.current.data).toBeUndefined();
    } finally {
      response.resolve('done');
      view.unmount();
      requestOrganizationGate.setUnscoped();
    }
  });

  it('rejects a stale session after route confirmation without including either identity', async () => {
    requestOrganizationGate.setConfirmed('org-b');
    const view = renderHook(() => useReport(['private']), {
      wrapper: wrapperFor(client),
    });
    try {
      await waitFor(() =>
        expect(view.result.current.error?.message).toBe(
          'Organization context mismatch',
        ),
      );
      expect(view.result.current.data).toBeUndefined();
    } finally {
      view.unmount();
      requestOrganizationGate.setUnscoped();
    }
  });

  it('retains a persistent 403 when the confirmed route has not changed', async () => {
    requestOrganizationGate.setConfirmed('org-a');
    const refusal = Object.assign(new Error('Organization context mismatch'), {
      status: 403,
    });
    const view = renderHook(
      () =>
        useAuthedQuery({
          queryKey: ['post'],
          service: (value) => value,
          queryFn: async () => {
            throw refusal;
          },
        }),
      { wrapper: wrapperFor(client) },
    );
    try {
      await waitFor(() => expect(view.result.current.error).toBe(refusal));
    } finally {
      view.unmount();
      requestOrganizationGate.setUnscoped();
    }
  });

  it('is loading with no data on a cold first visit, then returns the data read with the token', async () => {
    const { first, view } = firstRenderOf(() => useReport(['row']), client);

    expect(first?.isLoading).toBe(true);
    expect(first?.data).toBeUndefined();
    await waitFor(() =>
      expect(view.result.current.data).toEqual(['row:token-a']),
    );
  });

  it('paints the cached data on the first render when the page is opened again', async () => {
    const firstVisit = renderHook(() => useReport(['row']), {
      wrapper: wrapperFor(client),
    });
    await waitFor(() =>
      expect(firstVisit.result.current.data).toEqual(['row:token-a']),
    );
    firstVisit.unmount();

    const { first } = firstRenderOf(() => useReport(['row']), client);

    expect(first?.isLoading).toBe(false);
    expect(first?.data).toEqual(['row:token-a']);
  });

  it('never paints another viewer’s cached data', async () => {
    const firstVisit = renderHook(() => useReport(['row']), {
      wrapper: wrapperFor(client),
    });
    await waitFor(() =>
      expect(firstVisit.result.current.data).toEqual(['row:token-a']),
    );
    firstVisit.unmount();

    identity.current = {
      getToken: async () => 'token-b',
      orgId: 'org-b',
      sessionId: 'session-b',
      userId: 'user-b',
    };
    const { first, view } = firstRenderOf(() => useReport(['row']), client);

    expect(first?.data).toBeUndefined();
    expect(first?.isLoading).toBe(true);
    await waitFor(() =>
      expect(view.result.current.data).toEqual(['row:token-b']),
    );
  });

  it('stays idle when disabled and loads through identity resolution', async () => {
    const disabled = renderHook(() => useReport(['row'], false), {
      wrapper: wrapperFor(client),
    });
    expect(disabled.result.current.fetchStatus).toBe('idle');
    expect(disabled.result.current.isLoading).toBe(false);

    identity.current = { ...identity.current, userId: null };
    const signedOut = renderHook(() => useReport(['row']), {
      wrapper: wrapperFor(client),
    });
    expect(signedOut.result.current.fetchStatus).toBe('idle');
    expect(signedOut.result.current.isLoading).toBe(true);
    identity.current = { ...identity.current, userId: 'user-a' };
    signedOut.rerender();
    await waitFor(() =>
      expect(signedOut.result.current.data).toEqual(['row:token-a']),
    );
    expect(signedOut.result.current.isLoading).toBe(false);
  });

  it('distinguishes an unused surface from one waiting for its scope', async () => {
    const { result, rerender } = renderHook(
      ({ enabled, isReady }) =>
        useAuthedQuery({
          enabled,
          isReady,
          queryKey: ['report', 'brand-1'],
          queryFn: (service: ReportService, signal) => service.read(signal),
          service: reportService(['row']),
        }),
      {
        initialProps: { enabled: false, isReady: false },
        wrapper: wrapperFor(client),
      },
    );
    expect(result.current.isLoading).toBe(false);
    rerender({ enabled: true, isReady: false });
    expect(result.current.isLoading).toBe(true);
    expect(result.current.fetchStatus).toBe('idle');
    rerender({ enabled: true, isReady: true });
    await waitFor(() => expect(result.current.data).toEqual(['row:token-a']));
    expect(result.current.isLoading).toBe(false);
    rerender({ enabled: true, isReady: false });
    expect(result.current.data).toEqual(['row:token-a']);
    expect(result.current.isLoading).toBe(false);
  });

  it('re-reads in the background on Refresh and keeps the current rows on screen', async () => {
    const view = renderHook(
      ({ rows, refreshKey }) => useReport(rows, true, refreshKey),
      {
        initialProps: { refreshKey: 0, rows: ['old'] },
        wrapper: wrapperFor(client),
      },
    );
    await waitFor(() =>
      expect(view.result.current.data).toEqual(['old:token-a']),
    );

    view.rerender({ refreshKey: 1, rows: ['new'] });

    expect(view.result.current.isLoading).toBe(false);
    expect(view.result.current.data).toEqual(['old:token-a']);
    await waitFor(() =>
      expect(view.result.current.data).toEqual(['new:token-a']),
    );
  });

  it('keeps the previous rows while the next page loads, within the same scope only', async () => {
    const view = renderHook(
      ({ brand, page }) =>
        useAuthedQuery({
          keepPreviousDataWithin: ['report', brand],
          queryFn: (service: ReportService, signal) => service.read(signal),
          queryKey: ['report', brand, page],
          service: reportService([`${brand}-${page}`]),
        }),
      {
        initialProps: { brand: 'brand-1', page: 1 },
        wrapper: wrapperFor(client),
      },
    );
    await waitFor(() =>
      expect(view.result.current.data).toEqual(['brand-1-1:token-a']),
    );

    view.rerender({ brand: 'brand-1', page: 2 });
    expect(view.result.current.data).toEqual(['brand-1-1:token-a']);
    expect(view.result.current.isLoading).toBe(false);
    await waitFor(() =>
      expect(view.result.current.data).toEqual(['brand-1-2:token-a']),
    );

    view.rerender({ brand: 'brand-2', page: 2 });
    expect(view.result.current.data).toBeUndefined();
    expect(view.result.current.isLoading).toBe(true);
  });
  it('matches an object scope by value, so a scope rebuilt each render keeps the rows', async () => {
    const view = renderHook(
      ({ brand, page }) =>
        useAuthedQuery({
          keepPreviousDataWithin: ['report', { brand }],
          queryFn: (service: ReportService, signal) => service.read(signal),
          queryKey: ['report', { brand }, { page }],
          service: reportService([`${brand}-${page}`]),
        }),
      {
        initialProps: { brand: 'brand-1', page: 1 },
        wrapper: wrapperFor(client),
      },
    );
    await waitFor(() =>
      expect(view.result.current.data).toEqual(['brand-1-1:token-a']),
    );

    view.rerender({ brand: 'brand-1', page: 2 });
    expect(view.result.current.data).toEqual(['brand-1-1:token-a']);
    expect(view.result.current.isLoading).toBe(false);

    view.rerender({ brand: 'brand-2', page: 2 });
    expect(view.result.current.data).toBeUndefined();
  });

  it('drops the previous rows when the viewer changes on a mounted list', async () => {
    const view = renderHook(
      () =>
        useAuthedQuery({
          keepPreviousDataWithin: ['report'],
          queryFn: (service: ReportService, signal) => service.read(signal),
          queryKey: ['report', 'brand-1'],
          service: (token: string): ReportService => ({
            read: () =>
              token === 'token-a'
                ? Promise.resolve(['secret:token-a'])
                : new Promise<string[]>(() => {}),
            token,
          }),
        }),
      { wrapper: wrapperFor(client) },
    );
    await waitFor(() =>
      expect(view.result.current.data).toEqual(['secret:token-a']),
    );

    identity.current = {
      getToken: async () => 'token-b',
      orgId: 'org-a',
      sessionId: 'session-b',
      userId: 'user-b',
    };
    view.rerender();

    expect(view.result.current.data).toBeUndefined();
    expect(view.result.current.isLoading).toBe(true);
  });
});
