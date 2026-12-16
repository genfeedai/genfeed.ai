// @vitest-environment jsdom

import '@testing-library/jest-dom/vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactElement } from 'react';
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from 'vitest';
import { ONBOARDING_STORAGE_KEYS } from '@/lib/onboarding/onboarding-access.util';
import SuccessContent from './success-content';

const getTokenMock = vi.fn();
const userReloadMock = vi.fn();
const resolveAuthTokenMock = vi.fn();
const patchMeMock = vi.fn();
const patchSettingsMock = vi.fn();
const assignMock = vi.fn();
const analyticsMocks = vi.hoisted(() => ({
  captureAnalyticsEvent: vi.fn(),
}));

vi.mock('@/lib/analytics', () => ({
  ANALYTICS_EVENTS: {
    ONBOARDING_COMPLETED: 'onboarding_completed',
  },
  captureAnalyticsEvent: analyticsMocks.captureAnalyticsEvent,
}));

vi.mock('@hooks/auth/use-auth-identity/use-auth-identity', () => ({
  useAuthIdentity: () => ({
    getToken: getTokenMock,
    isLoaded: true,
    isSignedIn: true,
    orgId: null,
    sessionId: 'session-123',
    userId: 'user-123',
  }),
}));

vi.mock('@hooks/auth/use-auth-user/use-auth-user', () => ({
  useAuthUser: () => ({
    isLoaded: true,
    isSignedIn: true,
    user: {
      id: 'user-123',
      reload: userReloadMock,
    },
  }),
}));

vi.mock('@contexts/user/brand-context/brand-context', () => ({
  useBrand: () => ({
    selectedBrand: {
      organization: { slug: 'acme-org' },
      slug: 'primary-brand',
    },
  }),
}));

vi.mock('@contexts/user/user-context/user-context', () => ({
  useCurrentUser: () => ({
    currentUser: {
      id: 'user-123',
    },
  }),
}));

vi.mock('@helpers/auth/auth.helper', () => ({
  getPlaywrightAuthState: () => null,
  resolveAuthToken: (...args: unknown[]) => resolveAuthTokenMock(...args),
}));

vi.mock('@services/organization/users.service', () => ({
  UsersService: {
    getInstance: vi.fn(() => ({
      patchMe: patchMeMock,
      patchSettings: patchSettingsMock,
    })),
  },
}));

vi.mock('@services/core/logger.service', () => ({
  logger: {
    error: vi.fn(),
  },
}));

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return { useTranslations: translateFromCatalog };
});
vi.mock('next/image', () => ({
  default: ({ alt }: { alt?: string }) => (
    <div data-testid="next-image">{alt ?? 'image'}</div>
  ),
}));

const localStorageMock = (() => {
  let store: Record<string, string> = {};

  return {
    clear: () => {
      store = {};
    },
    getItem: (key: string) => store[key] ?? null,
    removeItem: (key: string) => {
      delete store[key];
    },
    setItem: (key: string, value: string) => {
      store[key] = value;
    },
  };
})();

/**
 * jsdom loads no stylesheet, so give the hidden utility its real effect, and
 * ask for reduced motion so that no animation can reveal hidden content later.
 */
function renderWithoutMotion(ui: ReactElement) {
  const style = document.createElement('style');
  style.textContent = '.opacity-0 { opacity: 0; }';
  document.head.append(style);
  vi.stubGlobal(
    'matchMedia',
    vi.fn((query: string) => ({
      addEventListener: vi.fn(),
      matches: query.includes('prefers-reduced-motion'),
      media: query,
      removeEventListener: vi.fn(),
    })),
  );
  onTestFinished(() => {
    style.remove();
    vi.unstubAllGlobals();
  });

  return render(ui);
}

describe('SuccessContent behavior', () => {
  beforeEach(() => {
    getTokenMock.mockReset();
    userReloadMock.mockReset();
    resolveAuthTokenMock.mockReset();
    patchMeMock.mockReset();
    patchSettingsMock.mockReset();
    assignMock.mockReset();
    analyticsMocks.captureAnalyticsEvent.mockReset();
    localStorageMock.clear();

    resolveAuthTokenMock.mockResolvedValue('api-token');
    patchMeMock.mockResolvedValue(undefined);
    userReloadMock.mockResolvedValue(undefined);

    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: localStorageMock,
    });

    Object.defineProperty(window, 'location', {
      configurable: true,
      value: {
        assign: assignMock,
      },
    });

    localStorage.setItem(
      ONBOARDING_STORAGE_KEYS.previewUrl,
      'https://cdn.genfeed.ai/preview.png',
    );
    localStorage.setItem(ONBOARDING_STORAGE_KEYS.brandDomain, 'acme.co');
    localStorage.setItem(ONBOARDING_STORAGE_KEYS.brandName, 'Acme');
    localStorage.setItem(ONBOARDING_STORAGE_KEYS.accessMode, 'cloud');
    localStorage.setItem(ONBOARDING_STORAGE_KEYS.source, 'oss-onboarding');
    localStorage.setItem(ONBOARDING_STORAGE_KEYS.contentType, 'image');
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('shows the whole page on first render with no animation running', () => {
    renderWithoutMotion(<SuccessContent />);

    expect(screen.getByRole('heading', { level: 1 })).toBeVisible();
    expect(screen.getByText('Your brand preview')).toBeVisible();
    for (const button of screen.getAllByRole('button')) {
      expect(button).toBeVisible();
    }
    expect(
      screen.getByRole('button', { name: 'Enter Workspace' }),
    ).toBeVisible();
  });

  it('cleans onboarding storage keys and routes into the Agent homepage after completion', async () => {
    render(<SuccessContent />);

    await waitFor(() => {
      expect(screen.getByText('Enter Workspace')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Enter Workspace' }));

    await waitFor(() => {
      expect(patchMeMock).toHaveBeenCalledWith({ isOnboardingCompleted: true });
    });
    // genfeedai/genfeed.ai#5311: `onboarding_completed` is captured
    // server-side (gated on the atomic completion claim), never by this
    // client hook — an unconditional client capture here would double-emit
    // the event whenever two wizard tabs raced or the agent-first path
    // completed first.
    expect(analyticsMocks.captureAnalyticsEvent).not.toHaveBeenCalledWith(
      'onboarding_completed',
      expect.anything(),
    );

    expect(localStorage.getItem(ONBOARDING_STORAGE_KEYS.previewUrl)).toBeNull();
    expect(
      localStorage.getItem(ONBOARDING_STORAGE_KEYS.brandDomain),
    ).toBeNull();
    expect(localStorage.getItem(ONBOARDING_STORAGE_KEYS.brandName)).toBeNull();
    expect(localStorage.getItem(ONBOARDING_STORAGE_KEYS.accessMode)).toBeNull();
    expect(localStorage.getItem(ONBOARDING_STORAGE_KEYS.source)).toBeNull();
    expect(
      localStorage.getItem(ONBOARDING_STORAGE_KEYS.contentType),
    ).toBeNull();
    expect(assignMock).toHaveBeenCalledWith('/acme-org/primary-brand/agent');
    expect(patchSettingsMock).not.toHaveBeenCalled();
  });

  it('saves selected content preferences before completing onboarding', async () => {
    render(<SuccessContent />);

    await waitFor(() => {
      expect(
        screen.getByRole('button', { name: 'Images' }),
      ).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Images' }));
    fireEvent.click(screen.getByRole('button', { name: 'Music' }));
    fireEvent.click(screen.getByRole('button', { name: 'Enter Workspace' }));

    await waitFor(() => {
      expect(patchSettingsMock).toHaveBeenCalledWith('user-123', {
        contentPreferences: ['image', 'music'],
      });
    });

    expect(patchMeMock).toHaveBeenCalledWith({ isOnboardingCompleted: true });
    expect(assignMock).toHaveBeenCalledWith('/acme-org/primary-brand/agent');
  });
});
