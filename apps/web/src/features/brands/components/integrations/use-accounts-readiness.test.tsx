import {
  createTestQueryClient,
  queryClientWrapper,
} from '@app-tests/query-client.harness';
import { CredentialPlatform } from '@genfeedai/contracts';
import type { BrandDetailSocialConnection } from '@genfeedai/props/pages/brand-detail.props';
import { renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useAccountsReadiness } from './use-accounts-readiness';

const mocks = vi.hoisted(() => ({
  credentialsService: {} as Record<string, unknown>,
  getPublishingContext: vi.fn(),
}));

vi.mock('@hooks/auth/use-auth-identity/use-auth-identity', async () => ({
  useAuthIdentity: (await import('@app-tests/query-client.harness'))
    .useTestViewer,
}));

vi.mock('@services/organization/credentials.service', () => ({
  CredentialsService: { getInstance: () => mocks.credentialsService },
}));

vi.mock('@services/core/logger.service', () => ({
  logger: { error: vi.fn() },
}));

const connection = (
  credentialId: string,
  isConnected = true,
): BrandDetailSocialConnection => ({
  credentialId,
  externalId: credentialId,
  isConnected,
  name: credentialId,
  platform: CredentialPlatform.TWITTER,
});
const CONNECTIONS = [connection('one'), connection('two')];
const contextOf = (id: string) => ({
  account: { id },
  readiness: { state: 'publish_capable' },
});

describe('useAccountsReadiness', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getPublishingContext.mockImplementation(async (id: string) =>
      contextOf(id),
    );
    Object.assign(mocks.credentialsService, {
      getPublishingContext: mocks.getPublishingContext,
    });
  });

  it('keeps the accounts it could check when another check fails', async () => {
    mocks.getPublishingContext.mockImplementation(async (id: string) => {
      if (id === 'two') {
        throw new Error('provider down');
      }
      return contextOf(id);
    });
    const { result } = renderHook(
      () => useAccountsReadiness('brand-1', CONNECTIONS),
      { wrapper: queryClientWrapper() },
    );

    await waitFor(() =>
      expect(result.current.failedCredentialIds).toEqual(['two']),
    );
    expect(Object.keys(result.current.contexts)).toEqual(['one']);
  });

  it('does not check a disconnected account', async () => {
    const { result } = renderHook(
      () =>
        useAccountsReadiness('brand-1', [
          ...CONNECTIONS.slice(0, 1),
          connection('gone', false),
        ]),
      { wrapper: queryClientWrapper() },
    );

    await waitFor(() =>
      expect(Object.keys(result.current.contexts)).toEqual(['one']),
    );
    expect(result.current.failedCredentialIds).toEqual([]);
  });

  it('does not check a Facebook login that only reads ads', async () => {
    const adsOnly = {
      ...connection('ads'),
      externalId: null,
      platform: CredentialPlatform.FACEBOOK,
    };
    const { result } = renderHook(
      () => useAccountsReadiness('brand-1', [connection('one'), adsOnly]),
      { wrapper: queryClientWrapper() },
    );

    await waitFor(() =>
      expect(Object.keys(result.current.contexts)).toEqual(['one']),
    );
    expect(result.current.failedCredentialIds).toEqual([]);
  });

  it('shows the last answer on return while it re-checks, and never for another brand', async () => {
    const wrapper = queryClientWrapper(createTestQueryClient());
    const first = renderHook(
      () => useAccountsReadiness('brand-1', CONNECTIONS),
      { wrapper },
    );
    await waitFor(() =>
      expect(Object.keys(first.result.current.contexts)).toHaveLength(2),
    );
    first.unmount();

    mocks.getPublishingContext.mockReturnValue(new Promise(() => {}));
    const second = renderHook(
      () => useAccountsReadiness('brand-1', CONNECTIONS),
      { wrapper },
    );
    expect(Object.keys(second.result.current.contexts)).toHaveLength(2);
    second.unmount();

    const other = renderHook(
      () => useAccountsReadiness('brand-2', CONNECTIONS),
      { wrapper },
    );
    expect(other.result.current.contexts).toEqual({});
  });
});
