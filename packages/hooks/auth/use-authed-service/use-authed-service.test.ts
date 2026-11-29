import { requestOrganizationGate } from '@genfeedai/services/core/interceptor.service';
import {
  resolveAuthToken,
  resolveRequiredAuthToken,
} from '@helpers/auth/auth.helper';
import { useAuthedService } from '@hooks/auth/use-authed-service/use-authed-service';
import { renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mockUseAuthIdentity = vi.fn();

vi.mock('@hooks/auth/use-auth-identity/use-auth-identity', () => ({
  useAuthIdentity: () => mockUseAuthIdentity(),
}));

vi.mock('@helpers/auth/auth.helper', () => ({
  resolveAuthToken: vi.fn(),
  resolveRequiredAuthToken: vi.fn(),
}));

describe('useAuthedService', () => {
  const getTokenMock = vi.fn();
  const mockResolveAuthToken = vi.mocked(resolveAuthToken);
  const mockResolveRequiredAuthToken = vi.mocked(resolveRequiredAuthToken);

  beforeEach(() => {
    vi.clearAllMocks();
    mockResolveAuthToken.mockImplementation(async (getToken, opts) =>
      getToken(opts),
    );
    mockResolveRequiredAuthToken.mockImplementation(
      async (getToken, opts, createError) => {
        const token = await mockResolveAuthToken(getToken, opts);
        if (!token) {
          throw createError();
        }
        return token;
      },
    );
    mockUseAuthIdentity.mockReturnValue({
      getToken: getTokenMock,
    });
  });

  /** The service factory the hook wraps: builds a service bound to its token. */
  function serviceFactory() {
    return vi.fn((token: string) => ({ token }));
  }

  describe('while the organization is provisional', () => {
    afterEach(() => requestOrganizationGate.setUnscoped());

    it('mints no token and builds no service until the same organization is confirmed', async () => {
      const buildService = serviceFactory();
      getTokenMock.mockResolvedValue('jwt-token');
      requestOrganizationGate.setProvisional('org-a', 'user-1');
      const { result } = renderHook(() => useAuthedService(buildService));

      const service = result.current();
      await new Promise((resolve) => setImmediate(resolve));
      expect(getTokenMock).not.toHaveBeenCalled();

      requestOrganizationGate.setConfirmed('org-a');

      await expect(service).resolves.toEqual({ token: 'jwt-token' });
      expect(getTokenMock).toHaveBeenCalledTimes(1);
    });

    it('mints no token and builds no service when another organization is confirmed', async () => {
      const buildService = serviceFactory();
      requestOrganizationGate.setProvisional('org-a', 'user-1');
      const { result } = renderHook(() => useAuthedService(buildService));

      const service = result.current();
      requestOrganizationGate.setConfirmed('org-b');

      await expect(service).rejects.toMatchObject({
        isCancelled: true,
        silent: true,
      });
      expect(getTokenMock).not.toHaveBeenCalled();
      expect(buildService).not.toHaveBeenCalled();
    });
  });

  it('returns a service bound to the standard session token when no template is provided', async () => {
    getTokenMock.mockResolvedValue('jwt-token');

    const { result } = renderHook(() => useAuthedService(serviceFactory()));

    await expect(result.current()).resolves.toEqual({ token: 'jwt-token' });
    expect(getTokenMock).toHaveBeenCalledWith(undefined);
  });

  it('returns a service bound to the token of an explicit template', async () => {
    getTokenMock.mockResolvedValue('template-token');

    const { result } = renderHook(() =>
      useAuthedService(serviceFactory(), 'genfeed-jwt'),
    );

    await expect(result.current()).resolves.toEqual({
      token: 'template-token',
    });
    expect(getTokenMock).toHaveBeenCalledWith({ template: 'genfeed-jwt' });
  });

  it('does not cache an empty token result', async () => {
    getTokenMock.mockResolvedValueOnce(null).mockResolvedValueOnce('jwt-token');

    const { result } = renderHook(() => useAuthedService(serviceFactory()));

    await expect(result.current()).rejects.toThrow(
      'Authentication token unavailable',
    );
    await expect(result.current()).resolves.toEqual({ token: 'jwt-token' });
  });

  it('falls back to the playwright jwt token when the session token is null', async () => {
    mockResolveAuthToken.mockResolvedValue('playwright-jwt');

    const { result } = renderHook(() => useAuthedService(serviceFactory()));

    await expect(result.current()).resolves.toEqual({
      token: 'playwright-jwt',
    });
  });

  it('supports forcing a fresh token lookup', async () => {
    getTokenMock
      .mockResolvedValueOnce('cached-token')
      .mockResolvedValueOnce('fresh-token');

    const { result } = renderHook(() => useAuthedService(serviceFactory()));

    await expect(result.current()).resolves.toEqual({ token: 'cached-token' });
    await expect(result.current({ forceRefresh: true })).resolves.toEqual({
      token: 'fresh-token',
    });
    expect(getTokenMock).toHaveBeenNthCalledWith(2, {
      forceRefresh: true,
      template: undefined,
    });
  });
});
