import { buildBrowserAuthCallbackURL } from '@genfeedai/auth-client/callback';
import { betterAuth } from 'better-auth';
import { type MemoryDB, memoryAdapter } from 'better-auth/adapters/memory';
import { magicLink } from 'better-auth/plugins';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildBetterAuthMagicLinkOptions } from './better-auth.factory';
import type {
  IBetterAuthMagicLinkParams,
  ICreateBetterAuthOptions,
} from './better-auth.types';

const AUTH_BASE_URL = 'http://localhost:3000';
const AUTH_BASE_PATH = '/api/auth';
const AUTH_SECRET =
  'better-auth-magic-link-contract-secret-with-sufficient-entropy';
const TEST_EMAIL = 'magic-link-contract@example.com';

interface MagicLinkVerificationBody {
  session: {
    token: string;
    userId: string;
  };
  token: string;
  user: {
    email: string;
    id: string;
  };
}

interface SessionBody {
  session: {
    token: string;
    userId: string;
  };
  user: {
    email: string;
    id: string;
  };
}

function createMagicLinkContractHarness(
  storeToken?: 'hashed' | 'plain',
  deliveryError?: Error,
) {
  const database: MemoryDB = {
    account: [],
    session: [],
    user: [],
    verification: [],
  };
  let deliveredMagicLink: IBetterAuthMagicLinkParams | undefined;
  const sendMagicLink = vi.fn(
    async (params: IBetterAuthMagicLinkParams): Promise<void> => {
      if (deliveryError) {
        throw deliveryError;
      }
      deliveredMagicLink = params;
    },
  );
  const prisma = {
    user: {
      findFirst: vi.fn(),
    },
  } as unknown as ICreateBetterAuthOptions['prisma'];
  const magicLinkOptions = buildBetterAuthMagicLinkOptions({
    prisma,
    sendMagicLink,
    storeToken,
  });
  const auth = betterAuth({
    baseURL: AUTH_BASE_URL,
    database: memoryAdapter(database),
    rateLimit: { enabled: false },
    secret: AUTH_SECRET,
    plugins: [magicLink(magicLinkOptions)],
  });

  return {
    database,
    expiresInSeconds: magicLinkOptions.expiresIn ?? 300,
    getDeliveredMagicLink(): IBetterAuthMagicLinkParams {
      if (!deliveredMagicLink) {
        throw new Error('Expected Better Auth to deliver a magic link');
      }
      return deliveredMagicLink;
    },
    request(path: string, init?: RequestInit): Promise<Response> {
      return auth.handler(
        new Request(`${AUTH_BASE_URL}${AUTH_BASE_PATH}${path}`, init),
      );
    },
    sendMagicLink,
  };
}

async function requestMagicLink(
  harness: ReturnType<typeof createMagicLinkContractHarness>,
): Promise<Response> {
  return harness.request('/sign-in/magic-link', {
    body: JSON.stringify({ email: TEST_EMAIL }),
    headers: { 'content-type': 'application/json' },
    method: 'POST',
  });
}

async function verifyMagicLink(
  harness: ReturnType<typeof createMagicLinkContractHarness>,
  token: string,
): Promise<Response> {
  return harness.request(
    `/magic-link/verify?token=${encodeURIComponent(token)}`,
  );
}

function getSessionCookie(response: Response): string {
  const setCookie = response.headers.get('set-cookie');
  const sessionCookie = setCookie?.match(
    /(?:^|, )([^=;,]*session_token=[^;,]+)/,
  )?.[1];

  if (!sessionCookie) {
    throw new Error('Expected magic-link verification to set a session cookie');
  }
  return sessionCookie;
}

async function expectRecoverableInvalidTokenResponse(
  response: Response,
  rawToken: string,
): Promise<void> {
  const location = response.headers.get('location');
  const body = await response.text();

  expect(response.status).toBe(302);
  expect(location).toBe(`${AUTH_BASE_URL}/?error=INVALID_TOKEN`);
  expect(location).not.toContain(rawToken);
  expect(body).not.toContain(rawToken);
}

afterEach(() => {
  vi.useRealTimers();
});

describe('Better Auth magic-link lifecycle contract', () => {
  it('delivers the one-time link through the canonical callback without exposing token material in the request response', async () => {
    const harness = createMagicLinkContractHarness();

    const response = await requestMagicLink(harness);
    const responseBody = await response.text();
    const delivered = harness.getDeliveredMagicLink();

    expect(response.status).toBe(200);
    expect(JSON.parse(responseBody)).toEqual({ status: true });
    expect(harness.sendMagicLink).toHaveBeenCalledOnce();
    expect(delivered.email).toBe(TEST_EMAIL);
    expect(delivered.url).toContain('/api/auth/magic-link/verify');
    expect(delivered.url).toContain(encodeURIComponent(delivered.token));
    expect(responseBody).not.toContain(delivered.token);
    expect(response.headers.get('location')).toBeNull();
    expect(JSON.stringify(harness.database)).not.toContain(delivered.token);
  });

  it('returns a brand-new account to the OAuth consent screen the link was requested from (#11795)', async () => {
    const harness = createMagicLinkContractHarness();
    const consent =
      '/oauth/consent?client_id=c1&redirect_uri=https%3A%2F%2Fclaude.ai%2Fapi%2Fmcp%2Fauth_callback&state=s1&code_challenge=x1&code_challenge_method=S256';

    await harness.request('/sign-in/magic-link', {
      body: JSON.stringify({
        callbackURL: buildBrowserAuthCallbackURL(consent, AUTH_BASE_URL),
        email: TEST_EMAIL,
      }),
      headers: { 'content-type': 'application/json' },
      method: 'POST',
    });
    const emailed = new URL(harness.getDeliveredMagicLink().url);
    const verified = await harness.request(
      `/magic-link/verify${emailed.search}`,
    );

    expect(verified.status).toBe(302);
    const landed = new URL(verified.headers.get('location') ?? '');
    expect(landed.pathname).toBe('/');
    expect(landed.searchParams.get('callbackUrl')).toBe(consent);
  });

  it('returns an error instead of success when the delivery callback rejects', async () => {
    const providerDetail = 'private provider rejection detail';
    const harness = createMagicLinkContractHarness(
      undefined,
      new Error(providerDetail),
    );

    const response = await requestMagicLink(harness);
    const responseBody = await response.text();

    expect(response.status).toBeGreaterThanOrEqual(400);
    expect(responseBody).not.toContain('"status":true');
    expect(responseBody).not.toContain(providerDetail);
    expect(harness.sendMagicLink).toHaveBeenCalledOnce();
  });

  it('establishes a session from a valid token and authenticates the session cookie', async () => {
    const harness = createMagicLinkContractHarness();
    await requestMagicLink(harness);
    const delivered = harness.getDeliveredMagicLink();

    const verificationResponse = await verifyMagicLink(
      harness,
      delivered.token,
    );
    const verification =
      (await verificationResponse.json()) as MagicLinkVerificationBody;
    const sessionCookie = getSessionCookie(verificationResponse);
    const sessionResponse = await harness.request('/get-session', {
      headers: { cookie: sessionCookie },
    });
    const session = (await sessionResponse.json()) as SessionBody;

    expect(verificationResponse.status).toBe(200);
    expect(verification.user.email).toBe(TEST_EMAIL);
    expect(verification.session.userId).toBe(verification.user.id);
    expect(verification.token).toBe(verification.session.token);
    expect(sessionResponse.status).toBe(200);
    expect(session.user).toEqual(verification.user);
    expect(session.session.userId).toBe(verification.user.id);
    expect(session.session.token).toBe(verification.session.token);
  });

  it('rejects an expired token without creating a session', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-07-20T12:00:00.000Z'));
    const harness = createMagicLinkContractHarness();
    await requestMagicLink(harness);
    const delivered = harness.getDeliveredMagicLink();
    vi.advanceTimersByTime((harness.expiresInSeconds + 1) * 1_000);

    const response = await verifyMagicLink(harness, delivered.token);

    await expectRecoverableInvalidTokenResponse(response, delivered.token);
    expect(harness.database.session ?? []).toHaveLength(0);
  });

  it('rejects a replay after one successful verification without minting another session', async () => {
    const harness = createMagicLinkContractHarness();
    await requestMagicLink(harness);
    const delivered = harness.getDeliveredMagicLink();

    const firstResponse = await verifyMagicLink(harness, delivered.token);
    const replayResponse = await verifyMagicLink(harness, delivered.token);

    expect(firstResponse.status).toBe(200);
    await expectRecoverableInvalidTokenResponse(
      replayResponse,
      delivered.token,
    );
    expect(harness.database.session ?? []).toHaveLength(1);
  });

  it('stores the plaintext token as identifier when storeToken is plain', async () => {
    const harness = createMagicLinkContractHarness('plain');
    await requestMagicLink(harness);
    const delivered = harness.getDeliveredMagicLink();
    const stored = harness.database.verification ?? [];

    expect(stored).toHaveLength(1);
    // 1.7 namespaces verification identifiers so an OAuth state row can never
    // be redeemed as a magic link (GHSA-965c-763c-88jm).
    expect(stored[0]?.identifier).toBe(`magic-link:${delivered.token}`);
    expect(JSON.stringify(harness.database)).toContain(delivered.token);

    const verificationResponse = await verifyMagicLink(
      harness,
      delivered.token,
    );

    expect(verificationResponse.status).toBe(200);
  });
});
