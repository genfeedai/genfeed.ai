import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  isSignedOutScope: false,
  useSession: vi.fn(),
}));

// This package has no DOM renderer, so the hooks run outside React.
vi.mock('react', async (importOriginal) => ({
  ...(await importOriginal<typeof import('react')>()),
  use: () => mocks.isSignedOutScope,
  useCallback: <T>(callback: T) => callback,
  useEffect: () => undefined,
  useRef: <T>(current: T) => ({ current }),
}));

vi.mock('./client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./client')>()),
  authClient: { useSession: mocks.useSession },
}));

import { useBetterAuthIdentity } from './session';

describe('useBetterAuthIdentity in a signed-out scope', () => {
  beforeEach(() => {
    mocks.useSession.mockReset();
    mocks.useSession.mockReturnValue({
      data: {
        session: { activeOrganizationId: 'org-1', id: 'session-1' },
        user: { id: 'user-1' },
      },
      error: null,
      isPending: false,
    });
  });

  it('is signed out and never subscribes to the session, which would request it', async () => {
    mocks.isSignedOutScope = true;
    const identity = useBetterAuthIdentity();

    expect(identity).toMatchObject({
      isLoaded: true,
      isSignedIn: false,
      userId: null,
    });
    await expect(identity.getToken()).resolves.toBeNull();
    expect(mocks.useSession).not.toHaveBeenCalled();
  });

  it('reads the session outside it', () => {
    mocks.isSignedOutScope = false;

    expect(useBetterAuthIdentity()).toMatchObject({
      isSignedIn: true,
      userId: 'user-1',
    });
  });
});
