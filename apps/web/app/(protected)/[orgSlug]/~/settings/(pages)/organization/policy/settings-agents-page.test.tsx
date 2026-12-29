import '@testing-library/jest-dom/vitest';
import { AgentAutonomyMode } from '@genfeedai/contracts';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import common from '../../../../../../../../messages/en/common.json';
import organizationSettings from '../../../../../../../../messages/en/pages/organizationSettings.json';
import settings from '../../../../../../../../messages/en/pages/settings.json';
import ui from '../../../../../../../../messages/en/ui.json';
import SettingsAgentsPage from './settings-agents-page';

const mocks = vi.hoisted(() => ({
  findAllPages: vi.fn(),
  isSettingsLoading: false,
  modelAccess: null as {
    isLocked: boolean;
    lockedModelKey: string | null;
    lockedModelLabel: string | null;
    reason: 'free_tier' | null;
  } | null,
  modelCosts: {} as Record<string, number>,
  loggerError: vi.fn(),
  organizationId: 'org-1',
  patchSettings: vi.fn(),
  refresh: vi.fn(),
  settings: {
    agentPolicy: {
      allowAdvancedOverrides: true,
      autonomyDefault: 'auto_publish',
      creditGovernance: {
        agentDailyCreditCap: 250,
        brandDailyCreditCap: 1000,
      },
      generationModelOverride: 'google/nano-banana-2',
      qualityTierDefault: 'high_quality',
      reviewModelOverride: 'gpt-5.4-mini',
      thinkingModelOverride: 'gpt-5.5',
    },
    enabledModelIds: ['gpt-5.5', 'gpt-5.4', 'gpt-5.4-mini', 'nano-id'],
  } as Record<string, unknown>,
}));

vi.mock('@contexts/user/brand-context/brand-context', () => ({
  useBrand: () => ({
    organizationId: mocks.organizationId,
  }),
}));

vi.mock('@hooks/auth/use-authed-service/use-authed-service', () => ({
  useAuthedService: (factory: (token: string) => unknown) => async () =>
    factory('test-token'),
}));

vi.mock('@/hooks/data/organization/use-organization/use-organization', () => ({
  useOrganization: () => ({
    isLoading: mocks.isSettingsLoading,
    refresh: mocks.refresh,
    settings: mocks.settings,
  }),
}));

vi.mock(
  '@/features/settings/hooks/use-agent-model-access/use-agent-model-access',
  () => ({
    useAgentModelAccess: () => ({
      isLoading: false,
      modelAccess: mocks.modelAccess,
      modelCosts: mocks.modelCosts,
    }),
  }),
);

vi.mock('@genfeedai/hooks/navigation/use-org-url', () => ({
  useOrgUrl: () => ({ orgHref: (path: string) => `/acme${path}` }),
}));

vi.mock('@services/core/logger.service', () => ({
  logger: {
    error: mocks.loggerError,
  },
}));

vi.mock('@services/organization/organizations.service', () => ({
  OrganizationsService: {
    getInstance: () => ({
      patchSettings: mocks.patchSettings,
    }),
  },
}));

vi.mock('@services/ai/models.service', () => ({
  ModelsService: {
    getInstance: () => ({
      findAllPages: mocks.findAllPages,
    }),
  },
}));

vi.mock('@ui/card/Card', () => ({
  default: ({ children, label }: { children?: ReactNode; label?: string }) => (
    <section>
      {label ? <h2>{label}</h2> : null}
      {children}
    </section>
  ),
}));

vi.mock('@ui/primitives', () => import('@ui/primitives/select'));
vi.mock('@ui/primitives/select', () => ({
  Select: ({
    children,
    disabled,
    onValueChange,
    value,
  }: {
    children: ReactNode;
    disabled?: boolean;
    onValueChange: (value: string) => void;
    value: string;
  }) => (
    <select
      disabled={disabled}
      value={value}
      onChange={(event) => onValueChange(event.target.value)}
    >
      {children}
    </select>
  ),
  SelectContent: ({ children }: { children: ReactNode }) => <>{children}</>,
  SelectItem: ({ children, value }: { children: ReactNode; value: string }) => (
    <option value={value}>{children}</option>
  ),
  SelectTrigger: ({ children }: { children: ReactNode }) => <>{children}</>,
  SelectValue: () => null,
}));

vi.mock('@ui/primitives/input', () => ({
  Input: ({
    id,
    onChange,
    type = 'text',
    value,
  }: {
    id?: string;
    onChange: (event: { target: { value: string } }) => void;
    type?: string;
    value: string;
  }) => (
    <input
      id={id}
      type={type}
      value={value}
      onChange={(event) => onChange(event)}
    />
  ),
}));

vi.mock('@ui/primitives/switch', () => ({
  Switch: ({
    isChecked,
    isDisabled,
    label,
    onChange,
    'aria-label': ariaLabel,
  }: {
    isChecked: boolean;
    isDisabled?: boolean;
    label?: string;
    'aria-label'?: string;
    onChange: (event: { target: { checked: boolean } }) => void;
  }) => (
    <button
      type="button"
      disabled={isDisabled}
      aria-pressed={isChecked}
      onClick={() => onChange({ target: { checked: !isChecked } })}
    >
      {label ?? ariaLabel}
    </button>
  ),
}));

describe('SettingsAgentsPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers({ shouldAdvanceTime: true });
    mocks.organizationId = 'org-1';
    mocks.isSettingsLoading = false;
    mocks.modelAccess = null;
    mocks.modelCosts = {};
    mocks.settings = {
      agentPolicy: {
        allowAdvancedOverrides: true,
        autonomyDefault: 'auto_publish',
        creditGovernance: {
          agentDailyCreditCap: 250,
          brandDailyCreditCap: 1000,
        },
        generationModelOverride: 'google/nano-banana-2',
        qualityTierDefault: 'high_quality',
        reviewModelOverride: 'gpt-5.4-mini',
        thinkingModelOverride: 'gpt-5.5',
      },
      enabledModelIds: ['gpt-5.5', 'gpt-5.4', 'gpt-5.4-mini', 'nano-id'],
    };
    mocks.patchSettings.mockResolvedValue({});
    mocks.refresh.mockResolvedValue(undefined);
    mocks.findAllPages.mockResolvedValue([
      {
        category: 'text',
        id: 'gpt-5.5-id',
        key: 'gpt-5.5',
        label: 'GPT-5.5',
      },
      {
        category: 'text',
        id: 'gpt-5.4-id',
        key: 'gpt-5.4',
        label: 'GPT-5.4',
      },
      {
        category: 'text',
        id: 'gpt-5.4-mini-id',
        key: 'gpt-5.4-mini',
        label: 'GPT-5.4 Mini',
      },
      {
        category: 'image',
        id: 'nano-id',
        key: 'google/nano-banana-2',
        label: 'Nano Banana 2 Lite',
      },
    ]);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  function renderPage() {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    return render(
      <NextIntlClientProvider
        locale="en"
        messages={{ common, pages: { organizationSettings, settings }, ui }}
      >
        <QueryClientProvider client={queryClient}>
          <SettingsAgentsPage />
        </QueryClientProvider>
      </NextIntlClientProvider>,
    );
  }

  it('gates every control behind a loading skeleton until settings load, and initializes from the real policy once they do', async () => {
    mocks.isSettingsLoading = true;
    const { rerender } = renderPage();

    // Nothing interactive exists yet — initialPolicyFormState's blank
    // defaults (allowAdvancedOverrides: false, empty caps) are a
    // placeholder, never a value an early click could persist over the
    // stored policy (#5228).
    expect(screen.queryAllByRole('combobox')).toHaveLength(0);
    expect(screen.queryAllByRole('button')).toHaveLength(0);
    expect(screen.queryAllByRole('textbox')).toHaveLength(0);
    expect(screen.queryByText('Autonomous Agent Policy')).toBeNull();

    mocks.isSettingsLoading = false;
    rerender(
      <NextIntlClientProvider
        locale="en"
        messages={{ common, pages: { organizationSettings, settings }, ui }}
      >
        <QueryClientProvider
          client={
            new QueryClient({ defaultOptions: { queries: { retry: false } } })
          }
        >
          <SettingsAgentsPage />
        </QueryClientProvider>
      </NextIntlClientProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText('Autonomous Agent Policy')).toBeInTheDocument();
    });

    const selects = screen.getAllByRole('combobox');
    fireEvent.change(selects[0], { target: { value: 'budget' } });

    await waitFor(() => {
      expect(mocks.patchSettings).toHaveBeenCalledWith(
        'org-1',
        expect.objectContaining({
          agentPolicy: expect.objectContaining({
            // From the real, loaded settings — not initialPolicyFormState's
            // false/blank defaults that would have applied had the gate not
            // waited for settings to load.
            allowAdvancedOverrides: true,
            autonomyDefault: AgentAutonomyMode.AUTO_PUBLISH,
            creditGovernance: expect.objectContaining({
              agentDailyCreditCap: 250,
              brandDailyCreditCap: 1000,
            }),
            qualityTierDefault: 'budget',
          }),
        }),
      );
    });
  });

  it('serializes overlapping saves so a slower earlier request can never overwrite a later one', async () => {
    const callOrder: string[] = [];
    let releaseFirstSave: () => void = () => undefined;
    mocks.patchSettings.mockImplementation(
      (
        _organizationId: string,
        payload: { agentPolicy: { qualityTierDefault?: string } },
      ) => {
        const label = payload.agentPolicy.qualityTierDefault;
        if (label === 'budget') {
          callOrder.push('start:budget');
          return new Promise((resolve) => {
            releaseFirstSave = () => {
              callOrder.push('end:budget');
              resolve({});
            };
          });
        }
        callOrder.push(`start:${label}`);
        callOrder.push(`end:${label}`);
        return Promise.resolve({});
      },
    );
    renderPage();

    const selects = screen.getAllByRole('combobox');
    fireEvent.change(selects[0], { target: { value: 'budget' } });
    fireEvent.change(selects[0], { target: { value: 'high_quality' } });

    // The second save is queued behind the first — it must not start (and
    // therefore cannot complete, and cannot overwrite the first's eventual
    // write) until the first request settles.
    await waitFor(() => {
      expect(callOrder).toEqual(['start:budget']);
    });
    expect(mocks.patchSettings).toHaveBeenCalledTimes(1);

    releaseFirstSave();

    await waitFor(() => {
      expect(callOrder).toEqual([
        'start:budget',
        'end:budget',
        'start:high_quality',
        'end:high_quality',
      ]);
    });
    expect(mocks.patchSettings).toHaveBeenCalledTimes(2);
    // The last call — high_quality — is also the last write, so it wins.
    expect(mocks.patchSettings.mock.calls.at(-1)?.[1]).toMatchObject({
      agentPolicy: { qualityTierDefault: 'high_quality' },
    });
  });

  it('loads existing policy settings and patches on each control change', async () => {
    renderPage();

    expect(screen.getByText('Autonomous Agent Policy')).toBeInTheDocument();
    expect(screen.getByText('Advanced Routing')).toBeInTheDocument();
    expect(screen.queryByText('Brand-Level Profiles')).toBeNull();
    expect(
      screen.queryByRole('button', { name: /save agent policy/i }),
    ).toBeNull();
    expect(screen.getByLabelText('Brand Daily Cap')).toHaveValue(1000);
    expect(screen.getByLabelText('Agent Daily Cap')).toHaveValue(250);

    const selects = screen.getAllByRole('combobox');
    expect(selects[0]).toHaveValue('high_quality');
    expect(selects[1]).toHaveValue(AgentAutonomyMode.AUTO_PUBLISH);
    await waitFor(() => {
      expect(screen.getAllByRole('combobox')[2]).toHaveValue('gpt-5.5');
    });
    expect(screen.getAllByRole('combobox')[3]).toHaveValue(
      'google/nano-banana-2',
    );
    expect(screen.getAllByRole('combobox')[4]).toHaveValue('gpt-5.4-mini');

    fireEvent.change(selects[0], { target: { value: 'budget' } });

    await waitFor(() => {
      expect(mocks.patchSettings).toHaveBeenCalledWith(
        'org-1',
        expect.objectContaining({
          agentPolicy: expect.objectContaining({
            qualityTierDefault: 'budget',
          }),
        }),
      );
    });

    fireEvent.change(selects[1], {
      target: { value: AgentAutonomyMode.SUPERVISED },
    });

    await waitFor(() => {
      expect(mocks.patchSettings).toHaveBeenCalledWith(
        'org-1',
        expect.objectContaining({
          agentPolicy: expect.objectContaining({
            autonomyDefault: AgentAutonomyMode.SUPERVISED,
          }),
        }),
      );
    });

    fireEvent.change(screen.getByLabelText('Brand Daily Cap'), {
      target: { value: '1500' },
    });
    fireEvent.change(screen.getByLabelText('Agent Daily Cap'), {
      target: { value: 'not-a-number' },
    });

    await vi.advanceTimersByTimeAsync(450);

    await waitFor(() => {
      expect(mocks.patchSettings).toHaveBeenCalledWith(
        'org-1',
        expect.objectContaining({
          agentPolicy: expect.objectContaining({
            creditGovernance: expect.objectContaining({
              agentDailyCreditCap: null,
              brandDailyCreditCap: 1500,
              useOrganizationPool: true,
            }),
          }),
        }),
      );
      expect(mocks.refresh).toHaveBeenCalled();
    });
  });

  it('patches simple tier controls, skips missing organization, and logs failures', async () => {
    mocks.settings = {
      agentPolicy: undefined,
      enabledModelIds: ['gpt-5.5'],
    };
    const { rerender } = renderPage();

    expect(
      screen.getByText('Default routing for most teams.'),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/Keep this off for most teams/),
    ).toBeInTheDocument();

    fireEvent.click(
      screen.getByRole('button', { name: 'Expose Raw Model Overrides' }),
    );

    await waitFor(() => {
      expect(mocks.patchSettings).toHaveBeenCalledWith(
        'org-1',
        expect.objectContaining({
          agentPolicy: expect.objectContaining({
            allowAdvancedOverrides: true,
          }),
        }),
      );
    });

    fireEvent.click(
      screen.getByRole('button', { name: 'Expose Raw Model Overrides' }),
    );
    fireEvent.change(screen.getByLabelText('Brand Daily Cap'), {
      target: { value: '' },
    });
    fireEvent.change(screen.getByLabelText('Agent Daily Cap'), {
      target: { value: '75' },
    });

    await vi.advanceTimersByTimeAsync(450);

    await waitFor(() => {
      expect(mocks.patchSettings).toHaveBeenCalledWith(
        'org-1',
        expect.objectContaining({
          agentPolicy: expect.objectContaining({
            allowAdvancedOverrides: false,
            creditGovernance: expect.objectContaining({
              agentDailyCreditCap: 75,
              brandDailyCreditCap: null,
            }),
            generationModelOverride: null,
            reviewModelOverride: null,
            thinkingModelOverride: null,
          }),
        }),
      );
    });

    vi.clearAllMocks();
    mocks.organizationId = '';
    rerender(
      <NextIntlClientProvider
        locale="en"
        messages={{ common, pages: { organizationSettings, settings }, ui }}
      >
        <QueryClientProvider
          client={
            new QueryClient({ defaultOptions: { queries: { retry: false } } })
          }
        >
          <SettingsAgentsPage />
        </QueryClientProvider>
      </NextIntlClientProvider>,
    );
    fireEvent.change(screen.getAllByRole('combobox')[0], {
      target: { value: 'budget' },
    });
    expect(mocks.patchSettings).not.toHaveBeenCalled();

    mocks.organizationId = 'org-1';
    mocks.patchSettings.mockRejectedValueOnce(new Error('save failed'));
    rerender(
      <NextIntlClientProvider
        locale="en"
        messages={{ common, pages: { organizationSettings, settings }, ui }}
      >
        <QueryClientProvider
          client={
            new QueryClient({ defaultOptions: { queries: { retry: false } } })
          }
        >
          <SettingsAgentsPage />
        </QueryClientProvider>
      </NextIntlClientProvider>,
    );
    fireEvent.change(screen.getAllByRole('combobox')[0], {
      target: { value: 'balanced' },
    });

    await waitFor(() => {
      expect(mocks.loggerError).toHaveBeenCalledWith(
        'Failed to update agent policy settings',
        expect.any(Error),
      );
    });
  });

  it('keeps a credit cap being typed when the settings are read again', async () => {
    const { rerender } = renderPage();
    const field = () => screen.getByLabelText('Agent Daily Cap');

    fireEvent.change(field(), { target: { value: '7512' } });

    // The save of an earlier edit lands and the settings are read again.
    mocks.settings = {
      ...mocks.settings,
      agentPolicy: {
        ...(mocks.settings.agentPolicy as Record<string, unknown>),
        creditGovernance: {
          agentDailyCreditCap: 751,
          brandDailyCreditCap: 1000,
        },
      },
    };
    rerender(
      <NextIntlClientProvider
        locale="en"
        messages={{ common, pages: { organizationSettings, settings }, ui }}
      >
        <QueryClientProvider
          client={
            new QueryClient({ defaultOptions: { queries: { retry: false } } })
          }
        >
          <SettingsAgentsPage />
        </QueryClientProvider>
      </NextIntlClientProvider>,
    );

    expect(field()).toHaveValue(7512);
  });

  it('offers only the enabled models of each picker, by name', async () => {
    mocks.settings = {
      ...mocks.settings,
      enabledModelIds: ['gpt-5.5-id', 'gpt-5.4-mini-id', 'nano-id'],
    };
    renderPage();

    const optionNames = (index: number) =>
      within(screen.getAllByRole('combobox')[index])
        .getAllByRole('option')
        .slice(1)
        .map((option) => option.textContent);

    await waitFor(() =>
      expect(optionNames(2)).toEqual(['GPT-5.4 Mini', 'GPT-5.5']),
    );
    expect(optionNames(3)).toEqual(['Nano Banana 2 Lite']);
  });

  it('shows per-message estimates on thinking model options for subscribers', async () => {
    mocks.modelCosts = { 'gpt-5.5': 3.24, 'gpt-5.4': 0.04 };
    renderPage();

    expect(
      await screen.findByRole('option', {
        name: 'GPT-5.5 · ≈ 3.2 credits / message',
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('option', {
        name: 'GPT-5.4 · ≈ <0.1 credits / message',
      }),
    ).toBeInTheDocument();
  });

  it('preserves stored model overrides on an unrelated save while the catalog is loading, then validates them once it loads', async () => {
    let resolveCatalog: (models: unknown[]) => void = () => {};
    mocks.findAllPages.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveCatalog = resolve;
        }),
    );
    renderPage();

    const selects = screen.getAllByRole('combobox');
    fireEvent.change(selects[0], { target: { value: 'budget' } });

    await waitFor(() => {
      expect(mocks.patchSettings).toHaveBeenCalled();
    });
    const [, firstPayload] = mocks.patchSettings.mock.calls[0] as [
      string,
      { agentPolicy: Record<string, unknown> },
    ];
    // `agentPolicy` is a JSON column replaced wholesale on every save — an
    // unrelated field change (quality tier here) must never omit or clear
    // an override it did not touch.
    expect(firstPayload.agentPolicy).toMatchObject({
      generationModelOverride: 'google/nano-banana-2',
      reviewModelOverride: 'gpt-5.4-mini',
      thinkingModelOverride: 'gpt-5.5',
    });

    resolveCatalog([
      {
        category: 'text',
        id: 'gpt-5.5-id',
        key: 'gpt-5.5',
        label: 'GPT-5.5',
      },
    ]);

    await waitFor(() => {
      expect(screen.getAllByRole('combobox')[2]).toHaveValue('gpt-5.5');
    });

    fireEvent.change(screen.getAllByRole('combobox')[0], {
      target: { value: 'high_quality' },
    });

    await waitFor(() => {
      const lastCall = mocks.patchSettings.mock.calls.at(-1) as [
        string,
        { agentPolicy: Record<string, unknown> },
      ];
      expect(lastCall[1].agentPolicy).toHaveProperty(
        'thinkingModelOverride',
        'gpt-5.5',
      );
    });
  });

  it('keeps an unresolved stored override on an unrelated save, and only clears it when the admin explicitly picks Auto', async () => {
    mocks.settings.agentPolicy = {
      ...(mocks.settings.agentPolicy as Record<string, unknown>),
      thinkingModelOverride: 'stale-cuid-no-longer-in-catalog',
    };
    renderPage();

    await waitFor(() => {
      // Shown as an explicit "unresolved" state, distinct from Auto, so the
      // admin can see the stored value did not silently vanish.
      expect(screen.getAllByRole('combobox')[2]).toHaveValue('__unresolved__');
    });

    fireEvent.change(screen.getAllByRole('combobox')[0], {
      target: { value: 'budget' },
    });

    await waitFor(() => {
      expect(mocks.patchSettings).toHaveBeenCalledWith(
        'org-1',
        expect.objectContaining({
          agentPolicy: expect.objectContaining({
            thinkingModelOverride: 'stale-cuid-no-longer-in-catalog',
          }),
        }),
      );
    });

    mocks.patchSettings.mockClear();
    fireEvent.change(screen.getAllByRole('combobox')[2], {
      target: { value: '__auto__' },
    });

    await waitFor(() => {
      expect(mocks.patchSettings).toHaveBeenCalledWith(
        'org-1',
        expect.objectContaining({
          agentPolicy: expect.objectContaining({
            thinkingModelOverride: null,
          }),
        }),
      );
    });
  });

  it('preserves an override key that is only enabled for a different selector category, on an unrelated save', async () => {
    mocks.settings.agentPolicy = {
      ...(mocks.settings.agentPolicy as Record<string, unknown>),
      // A valid catalog key, but it belongs to the generation (media)
      // category — the thinking selector must not show or accept it.
      thinkingModelOverride: 'google/nano-banana-2',
    };
    renderPage();

    await waitFor(() => {
      expect(screen.getAllByRole('combobox')[2]).toHaveValue('__unresolved__');
    });

    fireEvent.change(screen.getAllByRole('combobox')[0], {
      target: { value: 'budget' },
    });

    await waitFor(() => {
      expect(mocks.patchSettings).toHaveBeenCalledWith(
        'org-1',
        expect.objectContaining({
          agentPolicy: expect.objectContaining({
            thinkingModelOverride: 'google/nano-banana-2',
          }),
        }),
      );
    });
  });

  it('replaces the thinking model picker with the locked model and an upgrade hint on the free tier', async () => {
    mocks.modelAccess = {
      isLocked: true,
      lockedModelKey: 'deepseek/deepseek-v4-flash-0731',
      lockedModelLabel: 'DeepSeek V4.1 Flash',
      reason: 'free_tier',
    };
    renderPage();

    const notice = await screen.findByTestId('agent-model-lock-notice');
    expect(notice).toHaveTextContent(
      'Free plans run every agent on DeepSeek V4.1 Flash. Upgrade to choose any model.',
    );
    expect(screen.getByRole('link', { name: 'Upgrade' })).toHaveAttribute(
      'href',
      expect.stringContaining('settings=organization%2Fsubscription'),
    );
    // Generation + review overrides stay; the thinking picker is gone. The
    // model catalog is a separate, independently-loading query — wait for it
    // rather than asserting on whatever tick the lock notice happened to
    // settle on.
    await waitFor(() => {
      expect(screen.getAllByRole('combobox')).toHaveLength(4);
    });
  });
});
