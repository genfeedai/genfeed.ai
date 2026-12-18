import {
  ORGANIZATION_CONTEXT_HEADER,
  ORGANIZATION_CONTEXT_MISMATCH_MESSAGE,
} from '@genfeedai/contracts/constants';
import {
  clearRequestOrganizationId,
  requestOrganizationGate,
  setRequestOrganizationId,
} from '@services/core/interceptor.service';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, apiClient, registerApiAuthTokenGetter } from './client';

const API_BASE_URL = '/v1';
const fetchMock = vi.fn<typeof fetch>();

function createJsonResponse(body: unknown, init?: ResponseInit): Response {
  return new Response(JSON.stringify(body), {
    headers: {
      'Content-Type': 'application/json',
    },
    status: 200,
    ...init,
  });
}

beforeEach(() => {
  vi.stubGlobal('fetch', fetchMock);
  fetchMock.mockReset();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('apiClient', () => {
  describe('get', () => {
    it('should make GET request and return parsed JSON', async () => {
      const mockResponse = { data: 'test' };
      fetchMock.mockResolvedValueOnce(createJsonResponse(mockResponse));

      const result = await apiClient.get<typeof mockResponse>('/test-endpoint');

      expect(fetchMock).toHaveBeenCalledWith(`${API_BASE_URL}/test-endpoint`, {
        headers: { 'Content-Type': 'application/json' },
        method: 'GET',
      });
      expect(result).toEqual(mockResponse);
    });

    it('should handle abort signal', async () => {
      const controller = new AbortController();
      controller.abort();

      fetchMock.mockRejectedValueOnce(
        new DOMException('Aborted', 'AbortError'),
      );

      await expect(
        apiClient.get('/test', { signal: controller.signal }),
      ).rejects.toThrow();
    });
  });

  describe('post', () => {
    it('should make POST request with JSON body', async () => {
      const mockResponse = { data: 'test' };
      const data = { name: 'test' };
      fetchMock.mockResolvedValueOnce(createJsonResponse(mockResponse));

      await apiClient.post('/test', data);

      expect(fetchMock).toHaveBeenCalledWith(`${API_BASE_URL}/test`, {
        body: JSON.stringify(data),
        headers: { 'Content-Type': 'application/json' },
        method: 'POST',
      });
    });

    it('should handle undefined body', async () => {
      const mockResponse = { data: 'test' };
      fetchMock.mockResolvedValueOnce(createJsonResponse(mockResponse));

      const result = await apiClient.post('/test', undefined);

      expect(fetchMock).toHaveBeenCalledWith(`${API_BASE_URL}/test`, {
        body: undefined,
        headers: { 'Content-Type': 'application/json' },
        method: 'POST',
      });
      expect(result).toEqual(mockResponse);
    });
  });

  describe('put', () => {
    it('should make PUT request with JSON body', async () => {
      const mockResponse = { data: 'test' };
      const data = { name: 'updated' };
      fetchMock.mockResolvedValueOnce(createJsonResponse(mockResponse));

      await apiClient.put('/test/123', data);

      expect(fetchMock).toHaveBeenCalledWith(`${API_BASE_URL}/test/123`, {
        body: JSON.stringify(data),
        headers: { 'Content-Type': 'application/json' },
        method: 'PUT',
      });
    });
  });

  describe('patch', () => {
    it('should make PATCH request with JSON body', async () => {
      const mockResponse = { data: 'test' };
      const data = { status: 'active' };
      fetchMock.mockResolvedValueOnce(createJsonResponse(mockResponse));

      await apiClient.patch('/test/123', data);

      expect(fetchMock).toHaveBeenCalledWith(`${API_BASE_URL}/test/123`, {
        body: JSON.stringify(data),
        headers: { 'Content-Type': 'application/json' },
        method: 'PATCH',
      });
    });
  });

  describe('delete', () => {
    it('should make DELETE request', async () => {
      fetchMock.mockResolvedValueOnce(createJsonResponse({}));

      const result = await apiClient.delete('/test/123');

      expect(fetchMock).toHaveBeenCalledWith(`${API_BASE_URL}/test/123`, {
        headers: { 'Content-Type': 'application/json' },
        method: 'DELETE',
      });
      expect(result).toEqual({});
    });
  });

  describe('error handling', () => {
    it('should throw ApiError on non-ok response', async () => {
      fetchMock.mockResolvedValueOnce(
        createJsonResponse({ message: 'Not found' }, { status: 404 }),
      );

      await expect(apiClient.get('/not-found')).rejects.toThrow(ApiError);
    });

    it('should include status code in ApiError', async () => {
      fetchMock.mockResolvedValueOnce(
        createJsonResponse({ message: 'Server error' }, { status: 500 }),
      );

      try {
        await apiClient.get('/error');
      } catch (error) {
        expect(error).toBeInstanceOf(ApiError);
        expect((error as ApiError).statusCode).toBe(500);
        expect((error as ApiError).message).toBe('Server error');
      }
    });

    it('should include error data in ApiError', async () => {
      fetchMock.mockResolvedValueOnce(
        createJsonResponse(
          {
            code: 'VALIDATION_ERROR',
            details: ['field required'],
            message: 'Validation failed',
          },
          { status: 400 },
        ),
      );

      try {
        await apiClient.post('/test', {});
      } catch (error) {
        expect(error).toBeInstanceOf(ApiError);
        expect((error as ApiError).data).toEqual(
          expect.objectContaining({
            code: 'VALIDATION_ERROR',
          }),
        );
      }
    });

    it('reads the message from a JSON:API error instead of "HTTP error 400"', async () => {
      const body = {
        errors: [
          {
            code: 'WORKFLOW_MISSING_INPUT',
            detail: 'Missing required workflow input: visualAngle',
            meta: {
              missingInputs: [
                { label: 'Visual angle', name: 'visualAngle', type: 'text' },
              ],
            },
            status: '400',
            title: 'Missing required workflow input',
          },
        ],
      };
      fetchMock.mockResolvedValueOnce(
        createJsonResponse(body, { status: 400 }),
      );

      const error = await apiClient
        .post('/workflows/wf-1/execute', {})
        .catch((caught: unknown) => caught);

      expect(error).toBeInstanceOf(ApiError);
      expect((error as ApiError).message).toBe(
        'Missing required workflow input: visualAngle',
      );
      expect((error as ApiError).data).toEqual(body);
    });

    it('keeps the status line when the body has no message', async () => {
      fetchMock.mockResolvedValueOnce(
        new Response('<html>bad gateway</html>', { status: 502 }),
      );

      await expect(apiClient.get('/down')).rejects.toThrow('HTTP error 502');
    });
  });
});

describe('authorization', () => {
  afterEach(() => {
    registerApiAuthTokenGetter(null);
    clearRequestOrganizationId();
  });

  it('sends the routed organization header with the bearer token', async () => {
    registerApiAuthTokenGetter(async () => 'session-token');
    setRequestOrganizationId('org-a');
    fetchMock.mockResolvedValueOnce(createJsonResponse({}));

    await apiClient.get('/workflows', {
      headers: { [ORGANIZATION_CONTEXT_HEADER.toUpperCase()]: 'org-stale' },
    });

    expect(fetchMock).toHaveBeenCalledWith(`${API_BASE_URL}/workflows`, {
      headers: {
        Authorization: 'Bearer session-token',
        'Content-Type': 'application/json',
        [ORGANIZATION_CONTEXT_HEADER]: 'org-a',
      },
      method: 'GET',
    });
  });

  it('sends nothing and mints no token while the organization is provisional, then sends once with the header', async () => {
    const getToken = vi.fn(async () => 'session-token');
    registerApiAuthTokenGetter(getToken);
    requestOrganizationGate.setProvisional('org-a', 'user-1');
    fetchMock.mockResolvedValueOnce(createJsonResponse({}));

    const request = apiClient.get('/workflows');
    await new Promise((resolve) => setImmediate(resolve));
    expect(fetchMock).not.toHaveBeenCalled();
    expect(getToken).not.toHaveBeenCalled();

    requestOrganizationGate.setConfirmed('org-a');
    await request;

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0]?.[1]?.headers).toMatchObject({
      Authorization: 'Bearer session-token',
      [ORGANIZATION_CONTEXT_HEADER]: 'org-a',
    });
  });

  it('never sends a request made for an organization the check did not confirm', async () => {
    registerApiAuthTokenGetter(async () => 'session-token');
    requestOrganizationGate.setProvisional('org-a', 'user-1');

    const request = apiClient.get('/workflows');
    requestOrganizationGate.setConfirmed('org-b');

    await expect(request).rejects.toMatchObject({ isCancelled: true });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('attaches the session bearer token once a resolver is registered', async () => {
    registerApiAuthTokenGetter(async () => 'session-token');
    fetchMock.mockResolvedValueOnce(createJsonResponse({}));

    await apiClient.get('/workflows');

    expect(fetchMock).toHaveBeenCalledWith(`${API_BASE_URL}/workflows`, {
      headers: {
        Authorization: 'Bearer session-token',
        'Content-Type': 'application/json',
      },
      method: 'GET',
    });
  });

  it('omits the header when the resolver has no token to give', async () => {
    registerApiAuthTokenGetter(async () => null);
    fetchMock.mockResolvedValueOnce(createJsonResponse({}));

    await apiClient.get('/workflows');

    expect(fetchMock).toHaveBeenCalledWith(`${API_BASE_URL}/workflows`, {
      headers: { 'Content-Type': 'application/json' },
      method: 'GET',
    });
  });

  it('extends caller headers instead of replacing the defaults', async () => {
    registerApiAuthTokenGetter(async () => 'session-token');
    fetchMock.mockResolvedValueOnce(createJsonResponse({}));

    await apiClient.post(
      '/workflows/run',
      { id: 'workflow-1' },
      { headers: { 'X-Replicate-Api-Key': 'byok' } },
    );

    expect(fetchMock).toHaveBeenCalledWith(`${API_BASE_URL}/workflows/run`, {
      body: JSON.stringify({ id: 'workflow-1' }),
      headers: {
        Authorization: 'Bearer session-token',
        'Content-Type': 'application/json',
        'X-Replicate-Api-Key': 'byok',
      },
      method: 'POST',
    });
  });

  it('replaces a default header supplied under different casing', async () => {
    registerApiAuthTokenGetter(async () => 'session-token');
    fetchMock.mockResolvedValueOnce(createJsonResponse({}));

    await apiClient.post(
      '/workflows/run',
      { id: 'workflow-1' },
      { headers: { 'content-type': 'text/plain' } },
    );

    expect(fetchMock).toHaveBeenCalledWith(`${API_BASE_URL}/workflows/run`, {
      body: JSON.stringify({ id: 'workflow-1' }),
      headers: {
        Authorization: 'Bearer session-token',
        'Content-Type': 'text/plain',
      },
      method: 'POST',
    });
  });

  it('lets the generated bearer token win over a lowercase override', async () => {
    registerApiAuthTokenGetter(async () => 'session-token');
    fetchMock.mockResolvedValueOnce(createJsonResponse({}));

    await apiClient.get('/workflows', {
      headers: { authorization: 'Bearer stale' },
    });

    expect(fetchMock).toHaveBeenCalledWith(`${API_BASE_URL}/workflows`, {
      headers: {
        Authorization: 'Bearer session-token',
        'Content-Type': 'application/json',
      },
      method: 'GET',
    });
  });
});

describe('ApiError', () => {
  it('should have correct properties', () => {
    const error = new ApiError(404, 'Not found', {
      detail: 'Resource missing',
    });

    expect(error.statusCode).toBe(404);
    expect(error.message).toBe('Not found');
    expect(error.data).toEqual({ detail: 'Resource missing' });
    expect(error.name).toBe('ApiError');
  });

  it('should be instanceof Error', () => {
    const error = new ApiError(500, 'Server error');

    expect(error).toBeInstanceOf(Error);
    expect(error).toBeInstanceOf(ApiError);
  });
});

describe('a refused organization', () => {
  const refused: string[] = [];
  let unsubscribe: () => void = () => undefined;

  beforeEach(() => {
    refused.length = 0;
    registerApiAuthTokenGetter(async () => 'session-token');
    setRequestOrganizationId('org-a');
    unsubscribe = requestOrganizationGate.subscribeToRefusals((id) => {
      refused.push(id);
    });
  });

  afterEach(() => {
    unsubscribe();
    registerApiAuthTokenGetter(null);
    clearRequestOrganizationId();
  });

  const refuseWith = (detail: string): void => {
    fetchMock.mockResolvedValueOnce(
      createJsonResponse(
        { errors: [{ detail, status: '403', title: 'Forbidden' }] },
        { status: 403 },
      ),
    );
  };

  it('reports the organization of a refused request', async () => {
    refuseWith(ORGANIZATION_CONTEXT_MISMATCH_MESSAGE);

    await expect(apiClient.get('/things')).rejects.toThrow(ApiError);

    expect(refused).toEqual(['org-a']);
  });

  it('reports nothing for another 403', async () => {
    refuseWith('Insufficient permissions');

    await expect(apiClient.get('/things')).rejects.toThrow(ApiError);

    expect(refused).toEqual([]);
  });
});
