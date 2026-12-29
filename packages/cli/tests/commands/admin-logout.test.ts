import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { adminCommand } from '../../src/commands/admin';
import { getAdminSession, setAdminSession } from '../../src/config/store';

const { mockPrint } = vi.hoisted(() => ({ mockPrint: vi.fn() }));

vi.mock('../../src/config/store', () => {
  let session: unknown;
  return {
    getAdminSession: async () => session,
    getApiUrl: async () => 'https://api.example.test:8443/v1',
    setAdminSession: async (value: unknown) => {
      session = value;
    },
  };
});

vi.mock('../../src/ui/theme', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/ui/theme')>()),
  print: mockPrint,
}));

afterEach(() => {
  vi.unstubAllGlobals();
  mockPrint.mockClear();
});

describe('admin logout', () => {
  beforeEach(async () => {
    await setAdminSession({
      cookieName: 'better-auth.session_token',
      cookieValue: 'private-cookie',
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
    });
  });

  it('removes the session without a warning after a successful sign-out', async () => {
    vi.stubGlobal('fetch', async () => Response.json({ success: true }));

    await adminCommand.parseAsync(['logout'], { from: 'user' });

    expect(await getAdminSession()).toBeUndefined();
    expect(mockPrint.mock.calls.flat().join('\n')).toBe('✓ Admin session removed');
  });

  it.each([
    ['HTTP 403', async () => new Response('private-token', { status: 403 })],
    [
      'network error',
      async () => {
        throw new Error('private-cookie private-token');
      },
    ],
  ] as const)('clears local credentials and safely reports %s', async (reason, request) => {
    vi.stubGlobal('fetch', request);

    await adminCommand.parseAsync(['logout'], { from: 'user' });

    expect(await getAdminSession()).toBeUndefined();
    const output = mockPrint.mock.calls.flat().join('\n');
    expect(output).toContain('Admin session removed');
    expect(output).toContain(`Could not revoke it on the server (${reason})`);
    expect(output).not.toContain('private-cookie');
    expect(output).not.toContain('private-token');
  });
});
