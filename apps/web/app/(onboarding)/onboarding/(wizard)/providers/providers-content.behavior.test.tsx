// @vitest-environment jsdom

import '@testing-library/jest-dom/vitest';
import {
  createTestQueryClient,
  queryClientWrapper,
} from '@app-tests/query-client.harness';
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import type { ReactElement, ReactNode } from 'react';
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { ONBOARDING_STORAGE_KEYS } from '@/lib/onboarding/onboarding-access.util';
import ProvidersContent from './providers-content';

const {
  assignMock,
  getInstallReadinessMock,
  handleStepCompleteMock,
  patchSettingsMock,
  pushMock,
} = vi.hoisted(() => ({
  assignMock: vi.fn(),
  getInstallReadinessMock: vi.fn(),
  handleStepCompleteMock: vi.fn(),
  patchSettingsMock: vi.fn(),
  pushMock: vi.fn(),
}));

vi.mock('@genfeedai/auth-client/react', () => ({
  useAuth: () => ({
    getToken: vi.fn(),
  }),
}));

vi.mock('@contexts/onboarding/onboarding-context', () => ({
  useOnboarding: () => ({
    handleStepComplete: handleStepCompleteMock,
  }),
}));

vi.mock('@contexts/user/user-context/user-context', () => ({
  useCurrentUser: () => ({
    currentUser: {
      id: 'user-123',
      settings: {
        dashboardPreferences: {
          scopes: {},
        },
      },
    },
  }),
}));

vi.mock('@hooks/auth/use-auth-identity/use-auth-identity', async () => ({
  useAuthIdentity: (await import('@app-tests/query-client.harness'))
    .useTestViewer,
}));

vi.mock('@hooks/auth/use-authed-service/use-authed-service', () => ({
  useAuthedService: (factory: (token: string) => unknown) => async () =>
    factory('api-token'),
}));

vi.mock('@services/core/logger.service', () => ({
  logger: {
    error: vi.fn(),
  },
}));

vi.mock('@services/onboarding/onboarding.service', () => ({
  OnboardingService: {
    getInstance: vi.fn(() => ({
      getInstallReadiness: getInstallReadinessMock,
    })),
  },
}));

vi.mock('@services/organization/users.service', () => ({
  UsersService: {
    getInstance: vi.fn(() => ({
      patchSettings: patchSettingsMock,
    })),
  },
}));

vi.mock('next/link', () => ({
  default: ({
    children,
    className,
    href,
    onClick,
  }: {
    children: ReactNode;
    className?: string;
    href: string;
    onClick?: (event: { preventDefault: () => void }) => void;
  }) => (
    <a
      className={className}
      href={href}
      onClick={(event) => {
        onClick?.(event);
      }}
    >
      {children}
    </a>
  ),
}));

vi.mock('next/navigation', () => ({
  usePathname: () => '/',
  useRouter: () => ({
    push: pushMock,
  }),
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

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return { useTranslations: translateFromCatalog };
});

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

  return render(ui, { wrapper: queryClientWrapper() });
}

describe('ProvidersContent behavior', () => {
  beforeEach(() => {
    assignMock.mockReset();
    vi.unstubAllEnvs();
    getInstallReadinessMock.mockReset();
    handleStepCompleteMock.mockReset();
    patchSettingsMock.mockReset();
    pushMock.mockReset();
    localStorageMock.clear();

    getInstallReadinessMock.mockResolvedValue({
      access: {
        byokConfiguredProviders: [],
        byokEnabled: false,
        runtimeMode: 'server',
        selectedMode: null,
        serverDefaultsReady: true,
      },
      authMode: 'better_auth',
      billingMode: 'oss_local',
      localTools: {
        anyDetected: true,
        claude: true,
        codex: true,
        detected: ['Codex CLI', 'Claude CLI'],
      },
      providers: {
        anyConfigured: true,
        configured: ['openai', 'replicate'],
        fal: false,
        imageGenerationReady: true,
        openai: true,
        openrouter: true,
        replicate: true,
        textGenerationReady: true,
      },
      ui: {
        showBilling: false,
        showCloudUpgradeCta: true,
        showCredits: false,
        showLocalTools: true,
        showPricing: false,
      },
      workspace: {
        brandId: 'brand-123',
        hasBrand: true,
        hasOrganization: true,
        organizationId: 'org-123',
      },
    });
    patchSettingsMock.mockResolvedValue({});
    handleStepCompleteMock.mockResolvedValue(undefined);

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

    localStorage.setItem(ONBOARDING_STORAGE_KEYS.brandDomain, 'acme.co');
    localStorage.setItem(ONBOARDING_STORAGE_KEYS.brandName, 'Acme');
  });

  it('shows the whole page with no animation running', async () => {
    renderWithoutMotion(<ProvidersContent />);

    expect(screen.getByRole('heading', { level: 1 })).toBeVisible();
    expect(
      await screen.findByRole('button', {
        name: 'Continue with server defaults',
      }),
    ).toBeVisible();
    for (const element of [
      ...screen.getAllByRole('button'),
      ...screen.getAllByRole('heading'),
    ]) {
      expect(element).toBeVisible();
    }
  });

  it('persists server mode and advances to the summary step', async () => {
    render(<ProvidersContent />, { wrapper: queryClientWrapper() });

    await waitFor(() => {
      expect(
        screen.getByRole('button', { name: 'Continue with server defaults' }),
      ).toBeEnabled();
    });

    fireEvent.click(
      screen.getByRole('button', { name: 'Continue with server defaults' }),
    );

    await waitFor(() => {
      expect(patchSettingsMock).toHaveBeenCalledWith(
        'user-123',
        expect.objectContaining({
          dashboardPreferences: expect.objectContaining({
            onboarding: expect.objectContaining({
              accessMode: 'server',
              source: 'oss-onboarding',
            }),
          }),
        }),
      );
    });

    expect(handleStepCompleteMock).toHaveBeenCalledWith('providers');
    expect(pushMock).not.toHaveBeenCalledWith('/onboarding/summary');
    expect(assignMock).not.toHaveBeenCalled();
  });

  it('persists BYOK mode before routing to organization API keys', async () => {
    render(<ProvidersContent />, { wrapper: queryClientWrapper() });

    await waitFor(() => {
      expect(
        screen.getByRole('link', { name: 'Add my own API keys' }),
      ).toBeInTheDocument();
    });
    expect(
      await screen.findByText('Runtime: server defaults are ready'),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole('link', { name: 'Add my own API keys' }));

    await waitFor(() => {
      expect(patchSettingsMock).toHaveBeenCalledWith(
        'user-123',
        expect.objectContaining({
          dashboardPreferences: expect.objectContaining({
            onboarding: expect.objectContaining({
              accessMode: 'byok',
              source: 'oss-onboarding',
            }),
          }),
        }),
      );
    });

    expect(pushMock).toHaveBeenCalledWith(
      '/agent?settings=organization%2Fapi-keys',
    );
    expect(handleStepCompleteMock).toHaveBeenCalledWith('providers');
  });

  it('marks the saved access choice as the current selection', async () => {
    getInstallReadinessMock.mockResolvedValue({
      access: {
        byokConfiguredProviders: [],
        byokEnabled: false,
        runtimeMode: 'server',
        selectedMode: 'cloud',
        serverDefaultsReady: true,
      },
      authMode: 'better_auth',
      billingMode: 'oss_local',
      localTools: {
        anyDetected: false,
        claude: false,
        codex: false,
        detected: [],
      },
      providers: {
        anyConfigured: true,
        configured: ['openai'],
        fal: false,
        imageGenerationReady: true,
        openai: true,
        openrouter: true,
        replicate: false,
        textGenerationReady: true,
      },
      ui: {
        showBilling: false,
        showCloudUpgradeCta: true,
        showCredits: false,
        showLocalTools: true,
        showPricing: false,
      },
      workspace: {
        brandId: 'brand-123',
        hasBrand: true,
        hasOrganization: true,
        organizationId: 'org-123',
      },
    });

    render(<ProvidersContent />, { wrapper: queryClientWrapper() });

    await waitFor(() => {
      expect(
        screen.getByRole('button', { name: 'Use Genfeed Cloud' }),
      ).toBeEnabled();
    });

    expect(screen.getByText('Current')).toBeInTheDocument();
    const apiKeysLink = screen.getByRole('link', {
      name: 'Add my own API keys',
    });
    expect(apiKeysLink).not.toHaveClass('rounded-full');
    // The button fills the row on a phone, so the badge sits above it.
    expect(apiKeysLink.parentElement).toHaveClass('w-full');
  });

  it('flags a missing OpenRouter key and explains that provider keys are validated', async () => {
    const readiness = await getInstallReadinessMock();
    getInstallReadinessMock.mockResolvedValue({
      ...readiness,
      providers: {
        ...readiness.providers,
        anyConfigured: true,
        configured: ['openai'],
        openrouter: false,
        textGenerationReady: false,
      },
    });

    render(<ProvidersContent />, { wrapper: queryClientWrapper() });

    const openRouterRow = (
      await screen.findByRole('heading', { name: 'OpenRouter' })
    ).parentElement?.parentElement;

    expect(openRouterRow).toBeTruthy();
    expect(
      within(openRouterRow as HTMLElement).getByText('Missing server key'),
    ).toBeVisible();
    expect(
      within(openRouterRow as HTMLElement).getByText(/OPENROUTER_API_KEY/),
    ).toBeVisible();
    expect(screen.getByText(/placeholder values are rejected/i)).toBeVisible();
  });

  it('hides the local agent tools section when the deployment does not expose local tool detection', async () => {
    getInstallReadinessMock.mockResolvedValue({
      access: {
        byokConfiguredProviders: [],
        byokEnabled: false,
        runtimeMode: 'server',
        selectedMode: null,
        serverDefaultsReady: true,
      },
      authMode: 'better_auth',
      billingMode: 'cloud_billing',
      localTools: {
        anyDetected: false,
        claude: false,
        codex: false,
        detected: [],
      },
      providers: {
        anyConfigured: true,
        configured: ['openai', 'replicate'],
        fal: false,
        imageGenerationReady: true,
        openai: true,
        openrouter: true,
        replicate: true,
        textGenerationReady: true,
      },
      ui: {
        showBilling: true,
        showCloudUpgradeCta: false,
        showCredits: true,
        showLocalTools: false,
        showPricing: true,
      },
      workspace: {
        brandId: 'brand-123',
        hasBrand: true,
        hasOrganization: true,
        organizationId: 'org-123',
      },
    });

    render(<ProvidersContent />, { wrapper: queryClientWrapper() });

    await waitFor(() => {
      expect(
        screen.getByRole('button', { name: 'Use Genfeed Cloud' }),
      ).toBeEnabled();
    });

    expect(
      screen.queryByRole('button', { name: 'Continue with server defaults' }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByText('Server-configured providers'),
    ).not.toBeInTheDocument();
    expect(screen.queryByText('Local agent tools')).not.toBeInTheDocument();
    expect(
      screen.getByRole('link', { name: 'Add my own API keys' }),
    ).toBeVisible();
    // The intro and the action bar both name the plan own keys start at.
    expect(
      screen.getAllByText(/own provider keys with a Pro plan or higher/),
    ).toHaveLength(2);
  });

  it('persists cloud mode and redirects to cloud signup with brand context', async () => {
    render(<ProvidersContent />, { wrapper: queryClientWrapper() });

    await waitFor(() => {
      expect(
        screen.getByRole('button', { name: 'Use Genfeed Cloud' }),
      ).toBeEnabled();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Use Genfeed Cloud' }));

    await waitFor(() => {
      expect(patchSettingsMock).toHaveBeenCalledWith(
        'user-123',
        expect.objectContaining({
          dashboardPreferences: expect.objectContaining({
            onboarding: expect.objectContaining({
              accessMode: 'cloud',
              source: 'oss-onboarding',
            }),
          }),
        }),
      );
    });

    expect(assignMock).toHaveBeenCalledTimes(1);
    expect(handleStepCompleteMock).toHaveBeenCalledWith('providers');

    const redirectUrl = new URL(assignMock.mock.calls[0][0] as string);

    expect(redirectUrl.pathname).toBe('/sign-up');
    expect(redirectUrl.searchParams.get('accessMode')).toBe('cloud');
    expect(redirectUrl.searchParams.get('brandDomain')).toBe('acme.co');
    expect(redirectUrl.searchParams.get('brandName')).toBe('Acme');
    expect(redirectUrl.searchParams.get('source')).toBe('oss-onboarding');
    expect(pushMock).not.toHaveBeenCalledWith('/onboarding/summary');
  });

  it('paints the cached provider readiness at once when the step is revisited', async () => {
    const client = createTestQueryClient();
    const first = render(<ProvidersContent />, {
      wrapper: queryClientWrapper(client),
    });
    expect(
      await screen.findByText('Runtime: server defaults are ready'),
    ).toBeInTheDocument();
    first.unmount();

    getInstallReadinessMock.mockReturnValue(new Promise(() => {}));
    render(<ProvidersContent />, { wrapper: queryClientWrapper(client) });

    expect(
      screen.getByText('Runtime: server defaults are ready'),
    ).toBeInTheDocument();
    expect(
      screen.queryByText('Checking current access state...'),
    ).not.toBeInTheDocument();
    // The cached readiness is stale, so the revisit refreshes it behind it.
    await waitFor(() =>
      expect(getInstallReadinessMock).toHaveBeenCalledTimes(2),
    );
  });
});
