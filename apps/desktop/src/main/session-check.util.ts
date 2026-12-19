import { isObjectLike } from '@genfeedai/contracts/constants/type-guards.constant';
import { type IDesktopSession, isOptionalString } from './session-record.util';

interface ResolvedDesktopUser {
  userEmail?: string;
  userId: string;
  userName?: string;
}

const parseWhoamiUser = (value: unknown): ResolvedDesktopUser | null => {
  if (
    !isObjectLike(value) ||
    !isObjectLike(value.data) ||
    !isObjectLike(value.data.user)
  ) {
    return null;
  }

  const { email, id, name } = value.data.user;

  if (
    !isOptionalString(email) ||
    typeof id !== 'string' ||
    id.length === 0 ||
    !isOptionalString(name)
  ) {
    return null;
  }

  return {
    userEmail: email,
    userId: id,
    userName: name,
  };
};

const SESSION_CHECK_TIMEOUT_MS = 4_000;

type CredentialCheck<T> =
  | { status: 'rejected'; reason: string }
  | { status: 'unavailable'; reason: string }
  | { status: 'valid'; value: T };

export interface ConfirmedDesktopSession {
  sessionExpiresAt: string;
  user: ResolvedDesktopUser;
}

export type DesktopSessionCheck = CredentialCheck<ConfirmedDesktopSession>;

/** Names a failure (`TimeoutError`, `ENOTFOUND`) without its message. */
const describeNetworkError = (error: unknown): string => {
  if (!(error instanceof Error)) return 'unknown error';
  const { cause } = error;
  return isObjectLike(cause) && typeof cause.code === 'string'
    ? cause.code
    : error.name;
};

/**
 * Asks the API one question about a stored credential. Only `parse` (for a 2xx
 * body) or a 401 can reject it; a network error, timeout, 5xx, rate limit or
 * unreadable body says nothing about the credential and is `unavailable`.
 */
async function checkCredential<T>(
  name: string,
  url: string,
  headers: Record<string, string>,
  parse: (body: unknown) => CredentialCheck<T>,
): Promise<CredentialCheck<T>> {
  try {
    const response = await fetch(url, {
      headers,
      signal: AbortSignal.timeout(SESSION_CHECK_TIMEOUT_MS),
    });

    if (response.status === 401) {
      return { reason: `${name} rejected (HTTP 401)`, status: 'rejected' };
    }

    if (!response.ok) {
      return {
        reason: `${name} check failed (HTTP ${response.status})`,
        status: 'unavailable',
      };
    }

    return parse(await response.json());
  } catch (error) {
    return {
      reason: `${name} check failed (${describeNetworkError(error)})`,
      status: 'unavailable',
    };
  }
}

const parseApiKeyCheck = (
  body: unknown,
): CredentialCheck<ResolvedDesktopUser> => {
  const user = parseWhoamiUser(body);

  return user
    ? { status: 'valid', value: user }
    : { reason: 'API key check was unreadable', status: 'unavailable' };
};

/** Better Auth answers 200 `null` once a session is revoked or expired. */
const parseWebSessionCheck = (body: unknown): CredentialCheck<string> => {
  if (body === null) {
    return {
      reason: 'web session was revoked or has expired',
      status: 'rejected',
    };
  }

  const expiresAt =
    isObjectLike(body) && isObjectLike(body.session)
      ? body.session.expiresAt
      : undefined;

  return typeof expiresAt === 'string' && Number.isFinite(Date.parse(expiresAt))
    ? { status: 'valid', value: expiresAt }
    : { reason: 'web session check was unreadable', status: 'unavailable' };
};

/**
 * Checks both stored credentials. Reading the web session is also what renews
 * it: the server extends a session that is in use and returns the new expiry.
 */
export async function checkDesktopSession(
  apiEndpoint: string,
  session: IDesktopSession,
): Promise<DesktopSessionCheck> {
  const { cookieName, cookieValue } = session.sessionCookie;
  const [apiKey, webSession] = await Promise.all([
    checkCredential(
      'API key',
      `${apiEndpoint}/auth/whoami`,
      {
        Authorization: `Bearer ${session.token}`,
        'Content-Type': 'application/json',
      },
      parseApiKeyCheck,
    ),
    checkCredential(
      'web session',
      `${apiEndpoint}/auth/get-session`,
      { Cookie: `${cookieName}=${cookieValue}` },
      parseWebSessionCheck,
    ),
  ]);

  if (apiKey.status === 'rejected') return apiKey;
  if (webSession.status === 'rejected') return webSession;
  if (apiKey.status === 'unavailable') return apiKey;
  if (webSession.status === 'unavailable') return webSession;

  return {
    status: 'valid',
    value: { sessionExpiresAt: webSession.value, user: apiKey.value },
  };
}
