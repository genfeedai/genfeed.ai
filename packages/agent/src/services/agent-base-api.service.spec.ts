import { GENERATION_ENTRY_HEADER } from '@genfeedai/contracts/interfaces/content/generation-entry.interface';
import { getGenerationEntryHeaders } from '@services/core/generation-entry-headers';

vi.mock('@services/core/generation-entry-headers', () => ({
  getGenerationEntryHeaders: vi.fn(() => ({})),
}));

import {
  ORGANIZATION_CONTEXT_HEADER,
  ORGANIZATION_CONTEXT_MISMATCH_MESSAGE,
} from '@genfeedai/contracts/constants';
import {
  clearRequestOrganizationId,
  requestOrganizationGate,
  setRequestOrganizationId,
} from '@genfeedai/services/core/interceptor.service';
import type {
  AgentApiDecodeError,
  AgentApiRequestError,
} from './agent-api-error';
import {
  type AgentApiConfig,
  AgentBaseApiService,
} from './agent-base-api.service';

const mockFetch = vi.fn();
global.fetch = mockFetch;

describe('AgentBaseApiService', () => {
  const baseConfig: AgentApiConfig = {
    baseUrl: 'https://api.genfeed.ai',
    getToken: vi.fn().mockResolvedValue('test-token'),
  };

  beforeEach(() => {
    vi.clearAllMocks();
    mockFetch.mockReset();
    clearRequestOrganizationId();
  });

  describe('constructor', () => {
    it('should be defined', () => {
      const service = new AgentBaseApiService(baseConfig);
      expect(service).toBeDefined();
    });

    it('should store config', () => {
      const service = new AgentBaseApiService(baseConfig);
      expect((service as unknown as { config: AgentApiConfig }).config).toBe(
        baseConfig,
      );
    });
  });

  it('keeps the invocation entry on raw-fetch agent headers', async () => {
    vi.mocked(getGenerationEntryHeaders).mockReturnValue({
      [GENERATION_ENTRY_HEADER]: 'web',
    });
    const service = new AgentBaseApiService(baseConfig);
    expect(await service.headers()).toMatchObject({
      [GENERATION_ENTRY_HEADER]: 'web',
      Authorization: 'Bearer test-token',
    });
    vi.mocked(getGenerationEntryHeaders).mockReturnValue({});
  });

  it.each([
    { document: { data: null }, reason: 'missing-resource' },
    { document: {}, reason: 'invalid-document' },
  ])(
    'classifies $reason at the resource decoder boundary',
    async ({ document, reason }) => {
      mockFetch.mockResolvedValueOnce({
        json: vi.fn().mockResolvedValue(document),
        ok: true,
      });
      const service = new AgentBaseApiService(baseConfig);
      await expect(
        service.fetchResource(
          'https://api.genfeed.ai/execution',
          undefined,
          'Read failed',
          'Decode failed',
        ),
      ).rejects.toMatchObject({
        _tag: 'AgentApiDecodeError',
        reason,
      });
    },
  );

  describe('headers()', () => {
    it('should include Authorization header when token is present', async () => {
      const service = new AgentBaseApiService({
        ...baseConfig,
        getToken: vi.fn().mockResolvedValue('my-token'),
      });
      const headers = await service.headers();
      expect(headers.Authorization).toBe('Bearer my-token');
      expect(headers['Content-Type']).toBe('application/json');
    });

    it('should omit Authorization header when token is null', async () => {
      const service = new AgentBaseApiService({
        ...baseConfig,
        getToken: vi.fn().mockResolvedValue(null),
      });
      const headers = await service.headers();
      expect(headers.Authorization).toBeUndefined();
      expect(headers['Content-Type']).toBe('application/json');
    });

    it('should call getToken to retrieve the current token', async () => {
      const getToken = vi.fn().mockResolvedValue('fresh-token');
      const service = new AgentBaseApiService({ ...baseConfig, getToken });
      await service.headers();
      expect(getToken).toHaveBeenCalledOnce();
    });

    it('should send the confirmed routed organization so the API fails closed on drift', async () => {
      setRequestOrganizationId('org_alpha');
      const service = new AgentBaseApiService(baseConfig);

      const headers = await service.headers();

      expect(headers[ORGANIZATION_CONTEXT_HEADER]).toBe('org_alpha');
    });

    it('should mint no token while the organization is provisional, then send the confirmed one', async () => {
      const getToken = vi.fn().mockResolvedValue('fresh-token');
      const service = new AgentBaseApiService({ ...baseConfig, getToken });
      requestOrganizationGate.setProvisional('org_alpha', 'user-1');

      const pending = service.headers();
      await new Promise((resolve) => setImmediate(resolve));
      expect(getToken).not.toHaveBeenCalled();

      requestOrganizationGate.setConfirmed('org_alpha');
      const headers = await pending;

      expect(headers[ORGANIZATION_CONTEXT_HEADER]).toBe('org_alpha');
      expect(headers.Authorization).toBe('Bearer fresh-token');
    });

    it('should send no request when the check confirms another organization', async () => {
      const getToken = vi.fn().mockResolvedValue('fresh-token');
      const service = new AgentBaseApiService({ ...baseConfig, getToken });
      requestOrganizationGate.setProvisional('org_alpha', 'user-1');

      const pending = service.fetchJson('https://api.genfeed.ai/test');
      requestOrganizationGate.setConfirmed('org_beta');

      await expect(pending).rejects.toMatchObject({ isCancelled: true });
      expect(mockFetch).not.toHaveBeenCalled();
      expect(getToken).not.toHaveBeenCalled();
    });

    it('should omit the organization header while no organization is confirmed', async () => {
      const service = new AgentBaseApiService(baseConfig);

      const headers = await service.headers();

      expect(headers).not.toHaveProperty(ORGANIZATION_CONTEXT_HEADER);
    });
  });

  describe('fetchJson()', () => {
    it('should call fetch with the correct URL and merged headers', async () => {
      const mockResponse = { id: '1', name: 'test' };
      mockFetch.mockResolvedValueOnce({
        json: vi.fn().mockResolvedValue(mockResponse),
        ok: true,
      });

      const service = new AgentBaseApiService(baseConfig);
      const result = await service.fetchJson<{ id: string; name: string }>(
        'https://api.genfeed.ai/test',
      );

      expect(mockFetch).toHaveBeenCalledOnce();
      expect(mockFetch).toHaveBeenCalledWith(
        'https://api.genfeed.ai/test',
        expect.objectContaining({
          headers: expect.objectContaining({
            Authorization: 'Bearer test-token',
            'Content-Type': 'application/json',
          }),
        }),
      );
      expect(result).toEqual(mockResponse);
    });

    it('should throw with default message when response is not ok', async () => {
      mockFetch.mockResolvedValueOnce({
        json: vi.fn().mockResolvedValue({ message: 'Not Found' }),
        ok: false,
        status: 404,
      });

      const service = new AgentBaseApiService(baseConfig);
      await expect(
        service.fetchJson('https://api.genfeed.ai/missing'),
      ).rejects.toMatchObject({
        _tag: 'AgentApiRequestError',
        message: 'Request failed: 404 - Not Found',
        status: 404,
      });
    });

    it('should throw with custom error message when provided', async () => {
      mockFetch.mockResolvedValueOnce({
        json: vi.fn().mockResolvedValue({ message: 'Forbidden' }),
        ok: false,
        status: 403,
      });

      const service = new AgentBaseApiService(baseConfig);
      await expect(
        service.fetchJson(
          'https://api.genfeed.ai/secret',
          undefined,
          'Access denied',
        ),
      ).rejects.toMatchObject({
        _tag: 'AgentApiRequestError',
        message: 'Access denied: 403 - Forbidden',
        status: 403,
      });
    });

    it.each([
      [ORGANIZATION_CONTEXT_MISMATCH_MESSAGE, ['org_alpha']],
      ['Insufficient permissions', []],
    ])(
      'should report a refused organization for a 403 saying "%s"',
      async (detail, expected) => {
        mockFetch.mockResolvedValueOnce({
          json: vi.fn().mockResolvedValue({ errors: [{ detail }] }),
          ok: false,
          status: 403,
        });
        const refused: string[] = [];
        const unsubscribe = requestOrganizationGate.subscribeToRefusals(
          (id) => {
            refused.push(id);
          },
        );
        setRequestOrganizationId('org_alpha');

        await expect(
          new AgentBaseApiService(baseConfig).fetchJson(
            'https://api.genfeed.ai/threads',
          ),
        ).rejects.toMatchObject({ status: 403 });
        unsubscribe();

        expect(refused).toEqual(expected);
      },
    );

    it('should extract error.detail from JSON API error format', async () => {
      mockFetch.mockResolvedValueOnce({
        json: vi.fn().mockResolvedValue({
          errors: [{ detail: 'Invalid field value' }],
        }),
        ok: false,
        status: 422,
      });

      const service = new AgentBaseApiService(baseConfig);
      await expect(
        service.fetchJson('https://api.genfeed.ai/resource'),
      ).rejects.toMatchObject({
        _tag: 'AgentApiRequestError',
        detail: 'Invalid field value',
        message: 'Request failed: 422 - Invalid field value',
        status: 422,
      });
    });

    it('should handle array message field in error response', async () => {
      mockFetch.mockResolvedValueOnce({
        json: vi.fn().mockResolvedValue({
          message: ['field is required', 'field must be a string'],
        }),
        ok: false,
        status: 400,
      });

      const service = new AgentBaseApiService(baseConfig);
      await expect(
        service.fetchJson('https://api.genfeed.ai/bad'),
      ).rejects.toMatchObject({
        _tag: 'AgentApiRequestError',
        detail: 'field is required, field must be a string',
        message:
          'Request failed: 400 - field is required, field must be a string',
        status: 400,
      });
    });

    it('should omit Content-Type when body is FormData', async () => {
      mockFetch.mockResolvedValueOnce({
        json: vi.fn().mockResolvedValue({ uploaded: true }),
        ok: true,
      });

      const formData = new FormData();
      formData.append('file', new Blob(['test']), 'test.txt');

      const service = new AgentBaseApiService(baseConfig);
      await service.fetchJson('https://api.genfeed.ai/upload', {
        body: formData,
        method: 'POST',
      });

      const calledHeaders = mockFetch.mock.calls[0][1].headers as Record<
        string,
        string
      >;
      expect(calledHeaders['Content-Type']).toBeUndefined();
    });

    it('should merge custom headers with default headers', async () => {
      mockFetch.mockResolvedValueOnce({
        json: vi.fn().mockResolvedValue({}),
        ok: true,
      });

      const service = new AgentBaseApiService(baseConfig);
      await service.fetchJson('https://api.genfeed.ai/test', {
        headers: { 'X-Custom-Header': 'custom-value' },
      });

      const calledHeaders = mockFetch.mock.calls[0][1].headers as Record<
        string,
        string
      >;
      expect(calledHeaders['X-Custom-Header']).toBe('custom-value');
      expect(calledHeaders.Authorization).toBe('Bearer test-token');
    });

    it('retries once with a fresh token when the backend reports token expiry', async () => {
      const getToken = vi
        .fn()
        .mockResolvedValueOnce('expired-token')
        .mockResolvedValueOnce('fresh-token');

      mockFetch
        .mockResolvedValueOnce({
          json: vi.fn().mockResolvedValue({
            errors: [{ detail: 'Token expired' }],
          }),
          ok: false,
          status: 401,
        })
        .mockResolvedValueOnce({
          json: vi.fn().mockResolvedValue({ ok: true }),
          ok: true,
        });

      const service = new AgentBaseApiService({ ...baseConfig, getToken });
      await expect(
        service.fetchJson<{ ok: boolean }>('https://api.genfeed.ai/test'),
      ).resolves.toEqual({ ok: true });

      expect(getToken).toHaveBeenNthCalledWith(1, undefined);
      expect(getToken).toHaveBeenNthCalledWith(2, { forceRefresh: true });

      expect(mockFetch).toHaveBeenCalledTimes(2);
      expect(mockFetch.mock.calls[0]?.[1]).toEqual(
        expect.objectContaining({
          headers: expect.objectContaining({
            Authorization: 'Bearer expired-token',
          }),
        }),
      );
      expect(mockFetch.mock.calls[1]?.[1]).toEqual(
        expect.objectContaining({
          headers: expect.objectContaining({
            Authorization: 'Bearer fresh-token',
          }),
        }),
      );
    });

    it('does not retry unrelated 401 responses', async () => {
      const getToken = vi.fn().mockResolvedValue('same-token');

      mockFetch.mockResolvedValueOnce({
        json: vi.fn().mockResolvedValue({
          errors: [{ detail: 'Invalid token' }],
        }),
        ok: false,
        status: 401,
      });

      const service = new AgentBaseApiService({ ...baseConfig, getToken });
      await expect(
        service.fetchJson('https://api.genfeed.ai/test'),
      ).rejects.toMatchObject({
        _tag: 'AgentApiRequestError',
        detail: 'Invalid token',
        message: 'Request failed: 401 - Invalid token',
        status: 401,
      });

      expect(getToken).toHaveBeenCalledOnce();
      expect(mockFetch).toHaveBeenCalledOnce();
    });

    it('maps invalid success payloads to a typed decode error', async () => {
      mockFetch.mockResolvedValueOnce({
        json: vi.fn().mockRejectedValue(new Error('invalid json')),
        ok: true,
      });

      const service = new AgentBaseApiService(baseConfig);
      await expect(
        service.fetchJson('https://api.genfeed.ai/bad-json'),
      ).rejects.toEqual(
        expect.objectContaining({
          _tag: 'AgentApiDecodeError',
          message: 'Failed to decode JSON response',
        } satisfies Partial<AgentApiDecodeError>),
      );
    });

    it('maps transport failures to a typed request error', async () => {
      mockFetch.mockRejectedValueOnce(new Error('network down'));

      const service = new AgentBaseApiService(baseConfig);
      await expect(
        service.fetchJson('https://api.genfeed.ai/offline'),
      ).rejects.toEqual(
        expect.objectContaining({
          _tag: 'AgentApiRequestError',
          detail: 'network down',
          message: 'network down',
          status: 0,
        } satisfies Partial<AgentApiRequestError>),
      );
    });
  });
});
