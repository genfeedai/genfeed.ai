import { randomUUID } from 'node:crypto';
import { expect } from '@playwright/test';
import { fakePassword } from '../../../../packages/utils/test-secrets/fake-secrets';

/**
 * A real signed-up user for specs that call the API directly: Better Auth
 * sign-up, the session cookie exchanged for a JWT, onboarding completed. The
 * same three steps `auth.setup.ts` takes for the authed project.
 */

const SESSION_COOKIE_NAMES = [
  'better-auth.session_token',
  '__Secure-better-auth.session_token',
] as const;

export interface TwinUser {
  /** The Better Auth session cookie, for a browser that acts as this user. */
  cookie: { name: string; value: string };
  email: string;
  token: string;
}

function apiBase(): string {
  return (process.env.E2E_API_ENDPOINT ?? 'http://localhost:3010/v1').replace(
    /\/+$/u,
    '',
  );
}

function appOrigin(): string {
  return new URL(process.env.APP_BASE_URL ?? 'http://localhost:3000').origin;
}

export function appOriginHeader(): { origin: string } {
  return { origin: appOrigin() };
}

function sessionCookie(response: Response): { name: string; value: string } {
  for (const cookie of response.headers.getSetCookie()) {
    for (const name of SESSION_COOKIE_NAMES) {
      if (cookie.startsWith(`${name}=`)) {
        return { name, value: cookie.slice(name.length + 1).split(';')[0] };
      }
    }
  }
  throw new Error('Sign-up returned no session cookie.');
}

async function expectOk(response: Response, step: string): Promise<Response> {
  if (!response.ok) {
    throw new Error(
      `${step} failed (${response.status}): ${(await response.text()).slice(0, 300)}`,
    );
  }
  return response;
}

/**
 * Better Auth limits sign-ups to a few every ten seconds from one address, and
 * a run signs up one user per test. Wait out the limit rather than share users.
 */
const SIGN_UP_WINDOW_MS = 11_000;
let lastSignUpAt = 0;

/** Holds until the sign-up limit window has passed since the last API sign-up. */
export async function waitForSignUpWindow(): Promise<void> {
  await expect
    .poll(() => Date.now() - lastSignUpAt >= SIGN_UP_WINDOW_MS, {
      intervals: [1000],
      timeout: 30000,
    })
    .toBe(true);
}

async function signUpWithRetry(email: string): Promise<Response> {
  let response: Response | undefined;
  await expect
    .poll(
      async () => {
        response = await fetch(`${apiBase()}/auth/sign-up/email`, {
          body: JSON.stringify({
            email,
            name: 'Twin Buyer',
            password: fakePassword(),
          }),
          headers: {
            'content-type': 'application/json',
            ...appOriginHeader(),
          },
          method: 'POST',
        });
        lastSignUpAt = Date.now();
        return response.status;
      },
      { intervals: [2000], timeout: 60000 },
    )
    .not.toBe(429);
  if (!response) {
    throw new Error('Sign-up was never attempted.');
  }
  return response;
}

/** A user who just signed up: nothing of the onboarding is done yet. */
export async function signUpNewTwinUser(): Promise<TwinUser> {
  const email = `twin-${randomUUID()}@example.com`;
  const signUp = await expectOk(await signUpWithRetry(email), 'Sign-up');
  const cookie = sessionCookie(signUp);

  const tokenResponse = await expectOk(
    await fetch(`${apiBase()}/auth/token`, {
      headers: { cookie: `${cookie.name}=${cookie.value}` },
    }),
    'Token exchange',
  );
  const { token } = (await tokenResponse.json()) as { token?: string };
  if (!token) {
    throw new Error('Token exchange returned no JWT.');
  }
  return { cookie, email, token };
}

export async function signUpTwinUser(): Promise<TwinUser> {
  const user = await signUpNewTwinUser();
  await expectOk(
    await fetch(`${apiBase()}/users/me`, {
      body: JSON.stringify({ isOnboardingCompleted: true }),
      headers: {
        Authorization: `Bearer ${user.token}`,
        'content-type': 'application/json',
      },
      method: 'PATCH',
    }),
    'Onboarding',
  );
  return user;
}

export async function apiGet<T>(path: string, user: TwinUser): Promise<T> {
  const response = await expectOk(
    await fetch(`${apiBase()}${path}`, {
      headers: { Authorization: `Bearer ${user.token}` },
    }),
    `GET ${path}`,
  );
  return (await response.json()) as T;
}

/** POST that hands back the raw response, for a call that is expected to fail. */
export async function apiPostRaw(
  path: string,
  user: TwinUser,
  body: unknown,
): Promise<Response> {
  return await fetch(`${apiBase()}${path}`, {
    body: JSON.stringify(body),
    headers: {
      Authorization: `Bearer ${user.token}`,
      'content-type': 'application/json',
      ...appOriginHeader(),
    },
    method: 'POST',
  });
}

export async function apiPost<T>(
  path: string,
  user: TwinUser,
  body: unknown,
): Promise<T> {
  const response = await expectOk(
    await apiPostRaw(path, user, body),
    `POST ${path}`,
  );
  return (await response.json()) as T;
}

export async function apiPatch<T>(
  path: string,
  user: TwinUser,
  body: unknown,
): Promise<T> {
  const response = await expectOk(
    await fetch(`${apiBase()}${path}`, {
      body: JSON.stringify(body),
      headers: {
        Authorization: `Bearer ${user.token}`,
        'content-type': 'application/json',
        ...appOriginHeader(),
      },
      method: 'PATCH',
    }),
    `PATCH ${path}`,
  );
  return (await response.json()) as T;
}
