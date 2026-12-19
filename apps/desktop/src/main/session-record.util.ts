import { isObjectLike } from '@genfeedai/contracts/constants/type-guards.constant';
import type { IDesktopSession as IDesktopContractSession } from '@genfeedai/contracts/desktop';

export const SESSION_COOKIE_NAMES = new Set([
  '__Secure-better-auth.session_token',
  'better-auth.session_token',
]);

export interface IDesktopSessionCookie {
  cookieName: string;
  cookieValue: string;
  expiresAt: string;
  httpOnly: boolean;
  path: string;
  sameSite: 'lax' | 'none' | 'strict';
  secure: boolean;
}

export interface IDesktopSession extends IDesktopContractSession {
  sessionCookie: IDesktopSessionCookie;
}

export const isOptionalString = (value: unknown): value is string | undefined =>
  value === undefined || typeof value === 'string';

export const parseSessionCookie = (
  value: unknown,
): IDesktopSessionCookie | null => {
  if (!isObjectLike(value)) {
    return null;
  }

  const {
    cookieName,
    cookieValue,
    expiresAt,
    httpOnly,
    path,
    sameSite,
    secure,
  } = value;
  const expirationTime =
    typeof expiresAt === 'string' ? Date.parse(expiresAt) : Number.NaN;

  if (
    typeof cookieName !== 'string' ||
    !SESSION_COOKIE_NAMES.has(cookieName) ||
    typeof cookieValue !== 'string' ||
    cookieValue.length === 0 ||
    typeof expiresAt !== 'string' ||
    !Number.isFinite(expirationTime) ||
    typeof httpOnly !== 'boolean' ||
    path !== '/' ||
    (sameSite !== 'lax' && sameSite !== 'none' && sameSite !== 'strict') ||
    typeof secure !== 'boolean'
  ) {
    return null;
  }

  return {
    cookieName,
    cookieValue,
    expiresAt,
    httpOnly,
    path,
    sameSite,
    secure,
  };
};

const parseDesktopSession = (value: unknown): IDesktopSession | null => {
  if (!isObjectLike(value)) {
    return null;
  }

  const { issuedAt, sessionCookie, token, userEmail, userId, userName } = value;
  const parsedCookie = parseSessionCookie(sessionCookie);

  if (
    typeof issuedAt !== 'string' ||
    !Number.isFinite(Date.parse(issuedAt)) ||
    !parsedCookie ||
    typeof token !== 'string' ||
    !token.startsWith('gf_') ||
    !isOptionalString(userEmail) ||
    typeof userId !== 'string' ||
    userId.length === 0 ||
    !isOptionalString(userName)
  ) {
    return null;
  }

  return {
    issuedAt,
    sessionCookie: parsedCookie,
    token,
    userEmail,
    userId,
    userName,
  };
};

export const serializeSession = (session: IDesktopSession): string =>
  JSON.stringify(session);

export const deserializeSession = (value: string): IDesktopSession | null =>
  parseDesktopSession(JSON.parse(value) as unknown);
