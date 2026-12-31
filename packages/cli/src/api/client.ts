import { AGENT_THREAD_EVENTS_HAS_MORE_HEADER } from '@genfeedai/contracts/constants/agent-thread-events.constant';
import { type FetchOptions, ofetch } from 'ofetch';
import { getApiKey, getApiUrl } from '@/config/store';
import { ApiError, AuthError } from '@/utils/errors';

export interface ApiErrorResponse {
  error: string;
  message: string;
  statusCode: number;
}

export interface ApiRequestOptions {
  signal?: AbortSignal;
}

/** A request the server never answers must end; writing text can take minutes. */
const REQUEST_TIMEOUT_MS = 5 * 60_000;

async function createClient() {
  const baseURL = await getApiUrl();
  const apiKey = await getApiKey();

  return ofetch.create({
    baseURL,
    headers: {
      'Content-Type': 'application/json',
    },
    async onRequest({ options }) {
      if (apiKey) {
        options.headers.set('Authorization', `Bearer ${apiKey}`);
      }
    },
    async onResponseError({ response }) {
      const body = response._data as ApiErrorResponse | undefined;

      if (response.status === 401) {
        throw new AuthError(body?.message ?? 'Invalid or expired API key');
      }

      if (response.status === 403) {
        throw new ApiError(
          body?.message ?? 'Access denied',
          response.status,
          'Check your API key has the required scopes'
        );
      }

      if (response.status === 429) {
        const retryAfter = response.headers?.get('retry-after');
        const wait = retryAfter ? ` Retry in ${retryAfter}s.` : '';
        throw new ApiError(
          `Rate limited: too many requests.${wait}`,
          response.status,
          'Your plan sets the API rate limit. See it in Genfeed settings'
        );
      }

      throw new ApiError(
        body?.message ?? `Request failed with status ${response.status}`,
        response.status
      );
    },
    timeout: REQUEST_TIMEOUT_MS,
  });
}

export async function get<T>(path: string, options: ApiRequestOptions = {}): Promise<T> {
  const client = await createClient();
  return client<T>(path, {
    method: 'GET',
    ...(options.signal ? { signal: options.signal } : {}),
  });
}

/** Reads one page of a paged endpoint, and whether another page follows it. */
export async function getPage<T>(
  path: string,
  options: ApiRequestOptions = {}
): Promise<{ data: T; hasMore: boolean }> {
  const client = await createClient();
  const response = await client.raw<T>(path, {
    method: 'GET',
    ...(options.signal ? { signal: options.signal } : {}),
  });
  return {
    data: response._data as T,
    hasMore: response.headers.get(AGENT_THREAD_EVENTS_HAS_MORE_HEADER) === 'true',
  };
}

export async function post<T>(
  path: string,
  body?: FetchOptions['body'],
  options: ApiRequestOptions = {}
): Promise<T> {
  const client = await createClient();
  return client<T>(path, {
    body,
    method: 'POST',
    ...(options.signal ? { signal: options.signal } : {}),
  });
}

export async function patch<T>(
  path: string,
  body?: FetchOptions['body'],
  options: ApiRequestOptions = {}
): Promise<T> {
  const client = await createClient();
  return client<T>(path, {
    body,
    method: 'PATCH',
    ...(options.signal ? { signal: options.signal } : {}),
  });
}

export async function del<T>(path: string, options: ApiRequestOptions = {}): Promise<T> {
  const client = await createClient();
  return client<T>(path, {
    method: 'DELETE',
    ...(options.signal ? { signal: options.signal } : {}),
  });
}

export async function requireAuth(): Promise<string> {
  const apiKey = await getApiKey();
  if (!apiKey) {
    throw new AuthError();
  }
  return apiKey;
}
