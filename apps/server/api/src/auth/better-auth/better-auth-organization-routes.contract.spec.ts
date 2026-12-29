import { organization } from 'better-auth/plugins';
import { describe, expect, it, vi } from 'vitest';
import { BETTER_AUTH_BASE_PATH } from './better-auth.constants';
import {
  buildBetterAuthOrganizationOptions,
  createBetterAuthInstance,
} from './better-auth.factory';
import type { ICreateBetterAuthOptions } from './better-auth.types';

const BASE_URL = 'http://genfeed.localhost:3010';
// Never reached: the requests below carry no session.
const prisma = {} as ICreateBetterAuthOptions['prisma'];

const auth = createBetterAuthInstance({
  baseURL: BASE_URL,
  prisma,
  resolveIsEmailVerificationRequired: async () => false,
  secret: 'better-auth-organization-route-contract-secret',
  sendMagicLink: vi.fn(),
  sendResetPassword: vi.fn(),
  sendVerificationEmail: vi.fn(),
  trustedOrigins: [BASE_URL],
});

const organizationPaths = Object.values(
  organization(buildBetterAuthOrganizationOptions(prisma)).endpoints,
).flatMap((endpoint) => (endpoint.path ? [endpoint.path] : []));

function request(path: string, method: 'GET' | 'POST'): Promise<Response> {
  return auth.handler(
    new Request(`${BASE_URL}${BETTER_AUTH_BASE_PATH}${path}`, { method }),
  );
}

describe('Better Auth organization route contract', () => {
  it.each(organizationPaths)('does not serve %s', async (path) => {
    const responses = await Promise.all([
      request(path, 'GET'),
      request(path, 'POST'),
    ]);

    expect(responses.map((response) => response.status)).toEqual([404, 404]);
  });

  it('still serves the rest of the auth API', async () => {
    const response = await request('/ok', 'GET');

    expect(response.status).toBe(200);
  });
});
