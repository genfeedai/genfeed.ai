import { isRecord } from '@genfeedai/contracts/constants/type-guards.constant';
import { parseHttpStatusCode } from '@genfeedai/utils/error/json-api-status.util';

const REASON_CODE_PATTERN = /^[A-Z0-9_]{1,64}$/;

interface JsonApiErrorDocument {
  readonly errors?: unknown;
}

export interface JsonApiErrorMemberView {
  readonly code?: string;
  readonly detail?: string;
  readonly status?: number;
  readonly title?: string;
}

function getErrorDocument(error: unknown): JsonApiErrorDocument | null {
  if (!isRecord(error)) {
    return null;
  }
  if ('errors' in error) {
    return error;
  }

  const response = error.response;
  if (!isRecord(response) || !isRecord(response.data)) {
    return null;
  }
  return response.data;
}

export function getJsonApiErrorMember(
  error: unknown,
): JsonApiErrorMemberView | null {
  const document = getErrorDocument(error);
  const firstError = Array.isArray(document?.errors)
    ? document.errors.find(isRecord)
    : undefined;
  if (!firstError) {
    return null;
  }

  const code =
    typeof firstError.code === 'string' || typeof firstError.code === 'number'
      ? String(firstError.code)
      : undefined;

  return {
    code,
    detail:
      typeof firstError.detail === 'string' ? firstError.detail : undefined,
    status:
      parseHttpStatusCode(firstError.status) ??
      parseHttpStatusCode(firstError.code),
    title: typeof firstError.title === 'string' ? firstError.title : undefined,
  };
}

/**
 * Errors whose message describes the code, not the user's request: a failed
 * decode, a bad property read, or a raw HTTP client failure.
 */
const TECHNICAL_ERROR_NAMES = new Set([
  'AgentApiDecodeError',
  'AxiosError',
  'RangeError',
  'ReferenceError',
  'SyntaxError',
  'TypeError',
]);

/** The interceptor's own connection and sign-in copy, already written for users. */
const INTERCEPTOR_FLAGS = ['isAuthError', 'isNetworkError', 'isTimeout'];

function trimmed(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

/** A 4xx answer says what to change; anything else is the server's fault. */
function isRequestRefusal(status: number): boolean {
  return status >= 400 && status < 500;
}

function readErrorInstanceText(error: Error): string | undefined {
  const record = error as unknown as Record<string, unknown>;
  if (INTERCEPTOR_FLAGS.some((flag) => record[flag] === true)) {
    return trimmed(error.message);
  }
  if (TECHNICAL_ERROR_NAMES.has(error.name) || record.isAxiosError === true) {
    return undefined;
  }

  const status = record.status;
  if (typeof status === 'number') {
    if (!isRequestRefusal(status)) {
      return undefined;
    }
    const detail = trimmed(record.detail);
    if (detail) {
      return detail;
    }
    // The production interceptor's "Request failed with status 4xx" text.
    if ('statusText' in record) {
      return undefined;
    }
  }

  return trimmed(error.message);
}

/**
 * The text to show a user for a failed request. The server's words come
 * through only when the request was refused (4xx) and so tell the user what
 * to fix. Server faults, network and decode failures, and code errors show
 * `fallback`, so raw technical text never reaches the page.
 */
export function getJsonApiErrorMessage(
  error: unknown,
  fallback: string,
): string {
  const member = getJsonApiErrorMember(error);
  if (member) {
    if (member.status !== undefined && !isRequestRefusal(member.status)) {
      return fallback;
    }
    return trimmed(member.detail) ?? trimmed(member.title) ?? fallback;
  }

  return (error instanceof Error && readErrorInstanceText(error)) || fallback;
}

/**
 * Reads one named primitive out of the first error member's `meta`.
 *
 * `getJsonApiErrorMember` deliberately drops `meta` wholesale because a server
 * may put personal data in it. These readers keep that guarantee: the object
 * never escapes, and a caller only ever receives the single primitive it asked
 * for by name.
 */
function readErrorMetaValue(error: unknown, key: string): unknown {
  const document = getErrorDocument(error);
  const firstError = Array.isArray(document?.errors)
    ? document.errors.find(isRecord)
    : undefined;
  const meta = firstError?.meta;

  return isRecord(meta) ? meta[key] : undefined;
}

/**
 * Reads `key` from the first error member's `meta` as a finite number.
 * Returns undefined when the key is absent or holds any other type, so a
 * string in `meta` can never reach a caller through this reader.
 */
export function getJsonApiErrorMetaNumber(
  error: unknown,
  key: string,
): number | undefined {
  const value = readErrorMetaValue(error, key);

  return typeof value === 'number' && Number.isFinite(value)
    ? value
    : undefined;
}

/**
 * Reads `key` from the first error member's `meta` as a boolean. Returns
 * undefined when the key is absent or holds any other type, so a truthy
 * lookalike such as the string `'true'` is never treated as `true`.
 */
export function getJsonApiErrorMetaBoolean(
  error: unknown,
  key: string,
): boolean | undefined {
  const value = readErrorMetaValue(error, key);

  return typeof value === 'boolean' ? value : undefined;
}

/**
 * Reads `key` from the first error member's `meta` as a short string made of
 * letters, digits and underscores, which is what a machine-readable reason
 * code looks like. Free text and anything longer never comes out, so a hostile
 * or personal `meta` value cannot reach a caller through this reader.
 */
export function getJsonApiErrorMetaCode(
  error: unknown,
  key: string,
): string | undefined {
  const value = readErrorMetaValue(error, key);

  return typeof value === 'string' && REASON_CODE_PATTERN.test(value)
    ? value
    : undefined;
}

/** Only server-owned persisted video identity survives this bounded reader. */
export function getPersistedVideoIngredientIds(
  error: unknown,
): readonly string[] {
  const value =
    error instanceof Error && 'persistedVideoIngredientIds' in error
      ? error.persistedVideoIngredientIds
      : readErrorMetaValue(error, 'persistedVideoIngredientIds');
  if (
    !Array.isArray(value) ||
    value.length < 1 ||
    value.length > 4 ||
    new Set(value).size !== value.length ||
    value.some(
      (id) =>
        typeof id !== 'string' ||
        id.length < 1 ||
        id.length > 128 ||
        id.trim() !== id ||
        [...id].some((character) => {
          const code = character.charCodeAt(0);
          return code < 32 || (code >= 127 && code <= 159);
        }),
    )
  )
    return [];
  return [...value];
}
