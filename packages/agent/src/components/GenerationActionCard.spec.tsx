import '@agent-tests/media-preview-mocks';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { AgentThreadUiActionState } from '@genfeedai/agent/models/agent-chat.model';
import { AgentApiService } from '@genfeedai/agent/services/agent-api.service';
import { useAgentWorkObjectGateStore } from '@genfeedai/agent/stores/agent-work-object-gate.store';
import {
  ModelCategory,
  ModelLifecycle,
  ModelProvider,
  QualityTier,
} from '@genfeedai/contracts';
import type { IModel } from '@genfeedai/contracts/interfaces';
import { testId } from '@genfeedai/helpers/testing/test-id.helper';
import type { ModelChoicePickerProps } from '@genfeedai/props/ui/model-selector/model-selector.props';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import {
  type ComponentProps,
  type ReactElement,
  type ReactNode,
  useSyncExternalStore,
} from 'react';
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  type Mock,
  vi,
} from 'vitest';

const { copyToClipboard } = vi.hoisted(() => ({
  copyToClipboard: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('@genfeedai/services/core/clipboard.service', () => ({
  ClipboardService: {
    getInstance: () => ({ copyToClipboard }),
  },
}));

vi.mock('next-intl', () => ({
  useTranslations:
    () => (key: string, values?: Record<string, string | number>) => {
      const template =
        {
          acceptFullRun: 'Accept full run',
          acceptFullRunAria:
            'Accept the pilot and generate the full-length video',
          decline: 'Decline',
          declineAria: 'Decline this generation',
          declined: 'Declined — no credits were charged.',
          durationSeconds: '{seconds}s',
          estimateUnavailable: 'Estimate unavailable',
          large: 'Uses about {percent}% of your remaining usage',
          makeHd: 'Make it in HD',
          makeHdVideo: 'Make it in HD, {seconds}s',
          notEnough: 'Not enough usage left',
          generate: 'Generate',
          generateAria: 'Generate image',
          generateTooltip: 'Generate',
          references: 'References',
          referencesAria: 'Show or hide reference assets',
          replaced: 'Replaced by an updated review',
          updating: 'Updating',
          waiting: 'Waiting for you',
          generateVideoAria: 'Generate video',
          loadingModels: 'Loading Genfeed models…',
          noModelsEnabled: 'No models enabled',
          noModelsEnabledTitle: 'No models enabled for this workspace',
          editResult: 'Edit result',
          reuseSettings: 'Reuse generation settings',
          viewInLibrary: 'View Library',
          openInStudio: 'Open Studio',
          openInStudioAria: 'Open this generation in Studio',
          pilotCeilingReached:
            'Stopped after {count} rejected paid candidates. No further video generation will run for this clip.',
          pilotReady: 'Pilot ready',
          pilotReviewTitle:
            'Review this {seconds}s pilot before the full-length run',
          previewDescription: 'Read and edit the full generation prompt',
          previewEditorAria: 'Full prompt',
          previewTitle: 'Prompt',
          promptLabel: 'Prompt',
          readFull: 'Read & edit',
          resolvedModel: 'Model: {model}',
          readFullAria: 'Read and edit the full prompt',
          rejectPilot: 'Reject',
          rejectPilotAria: 'Reject this pilot',
          stop: 'Stop',
          stopAria: 'Stop generation',
          copyError: 'Copy error',
          errorCopied: 'Error copied',
          retry: 'Retry',
        }[key] ?? key;
      return template.replace(/\{(\w+)\}/g, (token, name: string) =>
        values?.[name] === undefined ? token : String(values[name]),
      );
    },
}));

vi.mock('@helpers/generation-controls.helper', async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import('@helpers/generation-controls.helper')
    >();

  return {
    ...actual,
    resolveGenerationModelControls: (
      model: IModel | null,
      generationType: 'image' | 'video',
    ) => ({
      availableAspectRatios: model?.aspectRatios?.length
        ? [...model.aspectRatios]
        : ['1:1', '16:9', '9:16', '4:3', '3:4'],
      defaultAspectRatio:
        model?.defaultAspectRatio ?? model?.aspectRatios?.[0] ?? '1:1',
      defaultDuration: model?.defaultDuration ?? 5,
      durationOptions:
        generationType === 'video'
          ? model?.durations?.length
            ? [...model.durations]
            : [5, 10]
          : [],
      showDuration: generationType === 'video',
    }),
  };
});

vi.mock('@ui/dropdowns/model-selector/useModelFavorites', () => ({
  useModelFavorites: () => ({
    favoriteModelKeys: [],
    onFavoriteToggle: vi.fn(),
  }),
}));

const capturedPickerProps: {
  hasImageInput?: boolean;
  isConversationScoped?: boolean;
  models?: readonly IModel[];
  onChange?: (selection: ModelChoiceSelection) => void;
  selection?: ModelChoiceSelection;
  type?: string;
} = {};

/** The picker opens on Auto: no result and no exact model is picked. */
const AUTO_SELECTION: ModelChoiceSelection = { choiceId: '', modelKey: '' };

vi.mock('@ui/dropdowns/model-selector/ModelChoicePicker', () => ({
  default: (props: ModelChoicePickerProps) => {
    Object.assign(capturedPickerProps, props);
    return <div data-testid="model-choice-picker" />;
  },
}));

vi.mock('@ui/dropdowns/aspect-ratio/AspectRatioDropdown', () => ({
  default: ({ placeholder }: { placeholder?: string }) => (
    <div data-testid="button-dropdown">{placeholder}</div>
  ),
}));

vi.mock('@ui/primitives/option-select', () => ({
  OptionSelect: ({
    ariaLabel,
    onValueChange,
    options,
    value,
  }: {
    ariaLabel: string;
    onValueChange: (value: string) => void;
    options: Array<{ label: string; value: string }>;
    value?: string;
  }) => (
    <div data-testid="outputs-button-dropdown">
      <button type="button" aria-label={ariaLabel}>
        {value}x
      </button>
      {options.map((option) => (
        <button
          key={option.value}
          onClick={() => onValueChange(option.value)}
          type="button"
        >
          {option.label}
        </button>
      ))}
    </div>
  ),
}));

const { selectHarness } = vi.hoisted(() => ({
  selectHarness: {
    onValueChange: undefined as ((value: string) => void) | undefined,
    value: undefined as string | undefined,
  },
}));

vi.mock('@ui/primitives/select', () => ({
  Select: ({
    children,
    onValueChange,
    value,
  }: {
    children: ReactNode;
    onValueChange?: (value: string) => void;
    value?: string;
  }) => {
    selectHarness.onValueChange = onValueChange;
    selectHarness.value = value;
    return (
      <div data-testid="select" data-value={value}>
        {children}
      </div>
    );
  },
  SelectContent: ({ children }: { children: ReactNode }) => (
    <div>{children}</div>
  ),
  SelectItem: ({ children, value }: { children: ReactNode; value: string }) => (
    <button onClick={() => selectHarness.onValueChange?.(value)} type="button">
      {children}
    </button>
  ),
  SelectTrigger: ({ children, id }: { children: ReactNode; id?: string }) => (
    <button
      aria-label={id === 'gen-action-outputs' ? 'Number of outputs' : undefined}
      id={id}
      type="button"
    >
      {id === 'gen-action-outputs' && selectHarness.value
        ? `${selectHarness.value}x`
        : children}
    </button>
  ),
  SelectValue: ({ placeholder }: { placeholder?: string }) => (
    <span>{placeholder}</span>
  ),
}));

const { brandState, orgUrlParams, storeState } = vi.hoisted(() => ({
  brandState: {
    personalSettings: null as Record<string, unknown> | null,
    // #4670 Open in Studio requires a brand to hand off to — every fixture
    // in this file is scoped to one brand, so this is never blank.
    brandId: 'brand-1',
    organizationId: '',
    // Fallback brand for `useOrgUrl().activeHref` when the route itself
    // carries no brand segment (#4716 P0 — the org-level Agent workspace).
    selectedBrand: {
      agentConfig: undefined as
        | {
            defaultAvatarPhotoUrl?: string | null;
            defaultVoiceRef?: {
              externalVoiceId?: string;
              source: 'catalog' | 'cloned';
            } | null;
          }
        | undefined,
      slug: 'test-brand',
    },
    settings: null as {
      defaultAvatarPhotoUrl?: string | null;
      defaultVoiceRef?: {
        externalVoiceId?: string;
        source: 'catalog' | 'cloned';
      } | null;
      defaultImageModel?: string | null;
      enabledModelIds?: string[];
    } | null,
    settingsLoading: false,
  },
  // Mutable so a single test can simulate the org-level Agent workspace
  // route (`/:orgSlug/~/agent`, no brand segment) without affecting the rest
  // of this file's fixtures, which stay on the default brand-scoped route.
  orgUrlParams: { brandSlug: 'test-brand', orgSlug: 'test-org' },
  storeState: {
    activeThreadId: 'thread-1',
    creditsRemaining: 100,
    error: null as string | null,
    setError: vi.fn(),
    setThreadUiBusy: vi.fn(),
    uiActionStatesByThread: {} as Record<
      string,
      Record<string, AgentThreadUiActionState>
    >,
  },
}));

vi.mock('@genfeedai/contexts/user/brand-context/brand-context', () => ({
  useBrand: () => brandState,
}));

vi.mock('@genfeedai/contexts/user/user-context/user-context', () => ({
  useOptionalUser: () => ({
    currentUser: { settings: brandState.personalSettings },
  }),
}));

// Overrides the package-wide `next/navigation` mock (tests/setup.ts) with a
// mutable `useParams` so the #4716 P0 regression test below can simulate a
// route with no brand segment.
vi.mock('next/navigation', () => ({
  useParams: () => orgUrlParams,
  usePathname: () => '/',
  useRouter: () => ({
    back: vi.fn(),
    prefetch: vi.fn(),
    push: vi.fn(),
    replace: vi.fn(),
  }),
  useSearchParams: () => new URLSearchParams(),
}));

vi.mock('@genfeedai/agent/stores/agent-chat.store', () => ({
  useAgentChatStore: Object.assign(
    (selector: (state: typeof storeState) => unknown) => selector(storeState),
    { getState: () => storeState },
  ),
}));

/** What each conversation makes things with, as the server would keep it. */
const conversationChoices = vi.hoisted(() => {
  let choices: Record<string, ModelChoices> = {};
  const listeners = new Set<() => void>();
  const none: ModelChoices = {};
  return {
    pick: (
      threadId: string,
      type: GenerationChoiceType,
      selection: ModelChoiceSelection,
    ) => {
      const { [type]: _replaced, ...others } = choices[threadId] ?? none;
      choices = {
        ...choices,
        [threadId]:
          selection.choiceId || selection.modelKey
            ? { ...others, [type]: selection }
            : others,
      };
      for (const listener of listeners) {
        listener();
      }
    },
    read: (threadId: string): ModelChoices => choices[threadId] ?? none,
    reset: () => {
      choices = {};
    },
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
});

vi.mock('@genfeedai/agent/hooks/use-agent-model-choices', () => ({
  useAgentModelChoices: () => {
    const threadId = storeState.activeThreadId ?? '';
    return {
      modelChoices: useSyncExternalStore(conversationChoices.subscribe, () =>
        conversationChoices.read(threadId),
      ),
      onModelChoiceChange: (
        type: GenerationChoiceType,
        selection: ModelChoiceSelection,
      ) => conversationChoices.pick(threadId, type, selection),
      updateFailure: null,
    };
  },
}));

import { buildDefaultAgentGenerationSetupValues } from '@genfeedai/agent/utils/agent-generation-setup.util';
import {
  type GenerationChoiceType,
  MODEL_KEYS,
  type ModelChoiceSelection,
  type ModelChoices,
} from '@genfeedai/contracts/constants';
import {
  buildAgentGenerationSetupScope,
  setGenerationSetupField,
  useGenerationSetupStore,
} from '@ui/dropdowns/generation-setup/generation-setup.store';
import { AgentGenerationReviewDockContext } from './AgentGenerationReviewDockContext';
import { GenerationActionCard } from './GenerationActionCard';

/**
 * The thread's ui-action state for a card's source, as the handler records it
 * on the ack and the run's events settle it.
 */
function setGenerationRun(
  action: 'confirm_generate_media' | 'decline_generate_media',
  sourceId: string,
  status: AgentThreadUiActionState['status'],
  error?: string,
): void {
  storeState.uiActionStatesByThread = {
    ...storeState.uiActionStatesByThread,
    'thread-1': {
      ...storeState.uiActionStatesByThread['thread-1'],
      [`${action}:${sourceId}`]: {
        action,
        ...(error ? { error } : {}),
        runId: `exec-${action}`,
        sequence: status === 'pending' ? 1 : 2,
        sourceId,
        status,
        updatedAt: '2026-09-28T09:00:00.000Z',
      },
    },
  };
}

/** A handler that acks: it records the run as pending, as the container does. */
function acceptingUiAction() {
  return vi.fn(
    async (
      action: string,
      payload?: Record<string, unknown>,
    ): Promise<'pending'> => {
      setGenerationRun(
        action as 'confirm_generate_media' | 'decline_generate_media',
        String(payload?.sourceActionId),
        'pending',
      );
      return 'pending';
    },
  );
}

interface AgentGenerationScopeParams {
  generationType: 'image' | 'video';
  threadId: string | null;
}

function writePreferredGenerationOutputs(
  value: number,
  scopeParams: AgentGenerationScopeParams,
): void {
  const scope = buildAgentGenerationSetupScope(
    scopeParams.threadId,
    scopeParams.generationType,
  );
  const defaults = buildDefaultAgentGenerationSetupValues(
    scopeParams.generationType,
  );
  setGenerationSetupField(scope, 'outputs', value, defaults);
}

function createModel(
  overrides: Partial<IModel> & Pick<IModel, 'key' | 'label'>,
): IModel {
  return {
    category: ModelCategory.IMAGE,
    cost: 1,
    createdAt: '2026-01-01',
    id: overrides.key,
    isActive: true,
    isDefault: false,
    isDeleted: false,
    provider: ModelProvider.REPLICATE,
    updatedAt: '2026-01-01',
    ...overrides,
  } as IModel;
}

function createApiServiceMock(options?: {
  createPrompt?: Mock;
  createStudioHandoff?: Mock;
  estimateGenerationCredits?: Mock;
  generateIngredient?: Mock;
  models?: IModel[];
}) {
  const createPrompt =
    options?.createPrompt ?? vi.fn().mockResolvedValue({ id: 'prompt-1' });
  const generateIngredient =
    options?.generateIngredient ??
    vi.fn().mockResolvedValue({
      id: 'image-1',
      url: 'https://cdn.test/image.png',
    });
  const estimateGenerationCredits =
    options?.estimateGenerationCredits ??
    vi.fn().mockImplementation(async (input: { modelKey?: string }) => ({
      credits: 1,
      isAvailable: true,
      modelKey: input.modelKey ?? 'quoted-auto-model',
    }));
  const createStudioHandoff =
    options?.createStudioHandoff ??
    vi.fn().mockResolvedValue({ id: 'handoff-1' });
  const models = options?.models ?? [];

  return Object.assign(
    new AgentApiService({
      baseUrl: 'http://genfeed.localhost:3010',
      getToken: async () => null,
    }),
    {
      createPrompt: vi.fn((...args: unknown[]) => createPrompt(...args)),
      createStudioHandoff: vi.fn((...args: unknown[]) =>
        createStudioHandoff(...args),
      ),
      estimateGenerationCredits: vi.fn((...args: unknown[]) =>
        estimateGenerationCredits(...args),
      ),
      generateIngredient: vi.fn((...args: unknown[]) =>
        generateIngredient(...args),
      ),
      getModels: vi.fn(() => Promise.resolve(models)),
    },
  );
}

async function clickGenerate(type: 'image' | 'video') {
  const button = await screen.findByRole('button', {
    name: new RegExp(`generate ${type}`, 'i'),
  });
  await waitFor(() => expect(button).toBeEnabled());
  fireEvent.click(button);
}

function renderGenerationActionCard(ui: ReactElement) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { gcTime: 0, retry: false } },
  });

  return render(ui, {
    wrapper: ({ children }) => (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    ),
  });
}

describe('GenerationActionCard', () => {
  it('blocks generation before work objects load and enables it after an empty result', async () => {
    useAgentWorkObjectGateStore.setState({ threads: {} });
    const apiService = createApiServiceMock();
    renderGenerationActionCard(
      <GenerationActionCard
        action={{
          generationParams: { prompt: 'A portrait.' },
          generationType: 'image',
          id: 'gated-action',
          title: 'Generate Image',
          type: 'generation_action_card',
        }}
        apiService={apiService}
      />,
    );
    const generate = await screen.findByRole('button', {
      name: /generate image/i,
    });
    expect(generate).toBeDisabled();
    fireEvent.click(generate);
    expect(apiService.createPrompt).not.toHaveBeenCalled();
    expect(apiService.generateIngredient).not.toHaveBeenCalled();
    await act(async () =>
      useAgentWorkObjectGateStore.getState().setObjects('thread-1', []),
    );
    await waitFor(() => expect(generate).toBeEnabled());
  });

  it('starts declined on reload and never offers another execution or decline', async () => {
    renderGenerationActionCard(
      <GenerationActionCard
        action={{
          id: 'persisted-declined',
          type: 'generation_action_card',
          title: 'Image',
          generationType: 'image',
          generationParams: { prompt: 'Portrait' },
          data: { decision: 'declined' },
        }}
        apiService={createApiServiceMock()}
        onUiAction={vi.fn()}
      />,
    );
    expect(
      screen.getByText('Declined — no credits were charged.'),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: /generate image/i }),
    ).toBeNull();
    expect(
      screen.queryByRole('button', { name: 'Decline this generation' }),
    ).toBeNull();
  });
  it('never reintroduces Decline for a persisted approved source', () => {
    renderGenerationActionCard(
      <GenerationActionCard
        action={{
          id: 'persisted-approved',
          type: 'generation_action_card',
          title: 'Image',
          generationType: 'image',
          generationParams: { prompt: 'Portrait' },
          data: { decision: 'approved' },
        }}
        apiService={createApiServiceMock()}
        onUiAction={vi.fn()}
      />,
    );
    expect(
      screen.queryByRole('button', { name: 'Decline this generation' }),
    ).toBeNull();
  });
  it('shows decline persistence failure without falsely marking the review declined', async () => {
    const onUiAction = vi.fn().mockResolvedValue(false);
    renderGenerationActionCard(
      <GenerationActionCard
        action={{
          id: 'decline-failure',
          type: 'generation_action_card',
          title: 'Image',
          generationType: 'image',
          generationParams: { prompt: 'Portrait' },
        }}
        apiService={createApiServiceMock()}
        onUiAction={onUiAction}
      />,
    );
    fireEvent.click(
      await screen.findByRole('button', { name: 'Decline this generation' }),
    );
    await waitFor(() =>
      expect(storeState.setError).toHaveBeenCalledWith(
        'Failed to decline generation. Try again.',
      ),
    );
    expect(
      screen.queryByText('Declined — no credits were charged.'),
    ).toBeNull();
    expect(
      screen.getByRole('button', { name: 'Decline this generation' }),
    ).toBeInTheDocument();
  });
  it('can start as a compact inferred-mode strip and reveal settings on demand', async () => {
    renderGenerationActionCard(
      <GenerationActionCard
        action={{
          generationParams: { prompt: 'A launch-day portrait.' },
          generationType: 'image',
          id: 'action-collapsed-mode-strip',
          title: 'Generate Image',
          type: 'generation_action_card',
        }}
        apiService={createApiServiceMock()}
        defaultCollapsed
      />,
    );

    expect(screen.queryByRole('textbox', { name: 'Prompt' })).toBeNull();
    fireEvent.click(
      screen.getByRole('button', { name: 'Expand generation card' }),
    );
    expect(
      await screen.findByRole('textbox', { name: 'Prompt' }),
    ).toBeVisible();
  });

  it('resolves prompt editor copy through the host agent catalog', () => {
    const source = readFileSync(
      join(__dirname, 'GenerationActionCardControls.tsx'),
      'utf8',
    );
    expect(source).toContain("useTranslations('agent.generationActionCard')");
    expect(source).toContain("translate('promptLabel')");
    expect(source).toContain("translate('loadingModels')");
    expect(source).toContain("translate('noModelsEnabled')");
    expect(source).toContain("translate('durationSeconds'");
    expect(source).not.toContain('{option}s');
    expect(source).not.toContain('const COPY =');
    expect(source).toContain('OptionSelect');
    expect(source).toContain('ariaLabel="Number of outputs"');
    expect(source).not.toContain('id="gen-action-outputs"');
    expect(source).toContain('ArrowUp');
    expect(source).not.toContain('Play');
    expect(source).not.toContain('Generate {isImage');
  });

  it('uses the prompt-bar send control and a single unlabeled toolbar row', async () => {
    renderGenerationActionCard(
      <GenerationActionCard
        action={{
          generationParams: {
            prompt: 'Editorial portrait with restrained studio lighting.',
          },
          generationType: 'image',
          id: 'action-prompt-bar-send',
          title: 'Generate Image',
          type: 'generation_action_card',
        }}
        apiService={createApiServiceMock()}
      />,
    );

    const send = await screen.findByRole('button', { name: 'Generate image' });
    expect(send).toHaveAttribute('aria-label', 'Generate image');
    expect(send.textContent).not.toMatch(/generate image/i);
    expect(screen.queryByText('Model')).not.toBeInTheDocument();
    expect(screen.queryByText('Aspect Ratio')).not.toBeInTheDocument();
    expect(screen.queryByText('Outputs')).not.toBeInTheDocument();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  beforeEach(() => {
    brandState.organizationId = '';
    brandState.selectedBrand = {
      agentConfig: undefined,
      slug: 'test-brand',
    };
    brandState.settings = null;
    brandState.personalSettings = { isAdvancedMode: true };
    brandState.settingsLoading = false;
    orgUrlParams.brandSlug = 'test-brand';
    orgUrlParams.orgSlug = 'test-org';
    storeState.activeThreadId = 'thread-1';
    conversationChoices.reset();
    useAgentWorkObjectGateStore.setState({ threads: {} });
    useAgentWorkObjectGateStore.getState().setObjects('thread-1', []);
    storeState.creditsRemaining = 100;
    storeState.error = null;
    storeState.uiActionStatesByThread = {};
    storeState.setError.mockReset();
    storeState.setThreadUiBusy.mockReset();
    for (const key of Object.keys(capturedPickerProps)) {
      delete capturedPickerProps[key as keyof typeof capturedPickerProps];
    }
    window.localStorage.clear();
    act(() => {
      useGenerationSetupStore.setState({
        reasonsByScope: {},
        setupByScope: {},
      });
    });
  });

  it('keeps the prompt field compact and opens an editable full prompt', async () => {
    renderGenerationActionCard(
      <GenerationActionCard
        action={{
          generationParams: {
            prompt:
              'SCENE: Professional boxing ring. SUBJECT: Athletic boxer in black gear. BACKGROUND: Blurred arena crowd. LIGHTING: Dramatic overhead spotlights. STYLE: Photorealistic sports photography. NEGATIVE: No text or watermarks.',
          },
          generationType: 'image',
          id: 'action-preview',
          title: 'Generate Image',
          type: 'generation_action_card',
        }}
        apiService={createApiServiceMock()}
      />,
    );

    const compactPrompt = await screen.findByRole('textbox', {
      name: 'Prompt',
    });
    expect(compactPrompt).toHaveAttribute('rows', '1');

    const readEdit = screen.getByRole('button', {
      name: 'Read and edit the full prompt',
    });
    expect(compactPrompt.parentElement).toContainElement(readEdit);

    fireEvent.click(readEdit);

    const fullPrompt = await screen.findByRole('textbox', {
      name: 'Full prompt',
    });
    expect(fullPrompt).not.toBeDisabled();
    expect(fullPrompt).toHaveValue(
      [
        'SCENE: Professional boxing ring.',
        '',
        'SUBJECT: Athletic boxer in black gear.',
        '',
        'BACKGROUND: Blurred arena crowd.',
        '',
        'LIGHTING: Dramatic overhead spotlights.',
        '',
        'STYLE: Photorealistic sports photography.',
        '',
        'NEGATIVE: No text or watermarks.',
      ].join('\n'),
    );
    expect(screen.getByRole('heading', { name: 'Prompt' })).toBeTruthy();

    fireEvent.change(fullPrompt, {
      target: { value: 'SCENE: A quieter ring.\n\nSUBJECT: One boxer.' },
    });
    expect(fullPrompt).toHaveValue(
      'SCENE: A quieter ring.\n\nSUBJECT: One boxer.',
    );

    fireEvent.click(screen.getByRole('button', { name: 'Close' }));

    await waitFor(() => {
      expect(screen.getByRole('textbox', { name: 'Prompt' })).toHaveValue(
        'SCENE: A quieter ring.\n\nSUBJECT: One boxer.',
      );
    });
  });

  it('hides the prompt preview when the copy already fits two rows', async () => {
    renderGenerationActionCard(
      <GenerationActionCard
        action={{
          generationParams: {
            prompt: 'A short boxing ring.',
          },
          generationType: 'image',
          id: 'action-short',
          title: 'Generate Image',
          type: 'generation_action_card',
        }}
        apiService={createApiServiceMock()}
      />,
    );

    await screen.findByRole('textbox', { name: 'Prompt' });
    expect(
      screen.queryByRole('button', { name: 'Read and edit the full prompt' }),
    ).toBeNull();
  });

  it('formats structured prompts with readable section breaks', async () => {
    renderGenerationActionCard(
      <GenerationActionCard
        action={{
          generationParams: {
            prompt:
              'SCENE: Professional boxing ring. SUBJECT: Athletic boxer in black gear. BACKGROUND: Blurred arena crowd. LIGHTING: Dramatic overhead spotlights. STYLE: Photorealistic sports photography. NEGATIVE: No text or watermarks.',
          },
          generationType: 'image',
          id: 'action-1',
          title: 'Generate Image',
          type: 'generation_action_card',
        }}
        apiService={createApiServiceMock()}
      />,
    );

    await waitFor(() => {
      expect(screen.getByRole('textbox')).toHaveValue(
        [
          'SCENE: Professional boxing ring.',
          '',
          'SUBJECT: Athletic boxer in black gear.',
          '',
          'BACKGROUND: Blurred arena crowd.',
          '',
          'LIGHTING: Dramatic overhead spotlights.',
          '',
          'STYLE: Photorealistic sports photography.',
          '',
          'NEGATIVE: No text or watermarks.',
        ].join('\n'),
      );
    });
  });

  it('converts escaped newlines in generated prompts into real line breaks', async () => {
    renderGenerationActionCard(
      <GenerationActionCard
        action={{
          generationParams: {
            prompt:
              'SCENE: Professional boxing ring.\\n\\nSUBJECT: Athletic boxer in black gear.',
          },
          generationType: 'image',
          id: 'action-2',
          title: 'Generate Image',
          type: 'generation_action_card',
        }}
        apiService={createApiServiceMock()}
      />,
    );

    await waitFor(() => {
      expect(screen.getByRole('textbox')).toHaveValue(
        'SCENE: Professional boxing ring.\n\nSUBJECT: Athletic boxer in black gear.',
      );
    });
  });

  it('passes Genfeed image models into the shared model selector', async () => {
    const imageModel = createModel({
      key: MODEL_KEYS.REPLICATE_GOOGLE_NANO_BANANA,
      label: 'Nano Banana',
    });
    const videoModel = createModel({
      category: ModelCategory.VIDEO,
      key: MODEL_KEYS.REPLICATE_GOOGLE_VEO_3,
      label: 'Veo 3',
    });

    renderGenerationActionCard(
      <GenerationActionCard
        action={{
          generationParams: {
            prompt: 'SCENE: Professional boxing ring.',
          },
          generationType: 'image',
          id: 'action-3',
          title: 'Generate Image',
          type: 'generation_action_card',
        }}
        apiService={createApiServiceMock({
          models: [imageModel, videoModel],
        })}
      />,
    );

    await waitFor(() => {
      expect(capturedPickerProps.models).toEqual([imageModel]);
    });

    expect(capturedPickerProps).toMatchObject({
      isConversationScoped: true,
      selection: AUTO_SELECTION,
      type: 'image',
    });
  });

  it('uses the outputs dropdown for multiple images, not multi-model checkboxes', async () => {
    const onUiAction = vi.fn().mockResolvedValue(undefined);

    renderGenerationActionCard(
      <GenerationActionCard
        action={{
          generationParams: {
            aspectRatio: '9:16',
            prompt: 'Editorial portrait with restrained studio lighting.',
          },
          generationType: 'image',
          id: 'action-outputs',
          title: 'Generate Image',
          type: 'generation_action_card',
        }}
        apiService={createApiServiceMock({
          models: [
            createModel({
              key: MODEL_KEYS.REPLICATE_GOOGLE_NANO_BANANA,
              label: 'Nano Banana',
            }),
          ],
        })}
        onUiAction={onUiAction}
      />,
    );

    const outputsTrigger = await screen.findByRole('button', {
      name: /number of outputs/i,
    });
    expect(outputsTrigger).toHaveTextContent('1x');
    fireEvent.click(screen.getByRole('button', { name: '2x' }));
    expect(outputsTrigger).toHaveTextContent('2x');

    await clickGenerate('image');

    await waitFor(() => {
      expect(onUiAction).toHaveBeenCalledWith(
        'confirm_generate_media',
        expect.objectContaining({
          outputs: 2,
          sourceActionId: 'action-outputs',
        }),
      );
    });
  });

  it('re-quotes changed outputs with the aspect ratio and blocks Generate until the fresh quote lands', async () => {
    const estimateGenerationCredits = vi.fn().mockResolvedValue({
      credits: 4,
      isAvailable: true,
      modelKey: MODEL_KEYS.REPLICATE_GOOGLE_NANO_BANANA,
    });

    renderGenerationActionCard(
      <GenerationActionCard
        action={{
          generationParams: {
            aspectRatio: '9:16',
            model: MODEL_KEYS.REPLICATE_GOOGLE_NANO_BANANA,
            prompt: 'Editorial portrait with restrained studio lighting.',
          },
          generationType: 'image',
          id: 'action-requote',
          title: 'Generate Image',
          type: 'generation_action_card',
        }}
        apiService={createApiServiceMock({
          estimateGenerationCredits,
          models: [
            createModel({
              key: MODEL_KEYS.REPLICATE_GOOGLE_NANO_BANANA,
              label: 'Nano Banana',
            }),
          ],
        })}
        onUiAction={vi.fn().mockResolvedValue(undefined)}
      />,
    );

    const generate = await screen.findByRole('button', {
      name: /generate image/i,
    });
    await waitFor(() => expect(generate).toBeEnabled(), { timeout: 2000 });
    expect(estimateGenerationCredits).toHaveBeenLastCalledWith(
      expect.objectContaining({ aspectRatio: '9:16', outputs: 1 }),
      expect.any(AbortSignal),
    );

    fireEvent.click(screen.getByRole('button', { name: '2x' }));
    expect(generate).toBeDisabled();

    await waitFor(
      () =>
        expect(estimateGenerationCredits).toHaveBeenLastCalledWith(
          expect.objectContaining({ aspectRatio: '9:16', outputs: 2 }),
          expect.any(AbortSignal),
        ),
      { timeout: 2000 },
    );
    await waitFor(() => expect(generate).toBeEnabled(), { timeout: 2000 });
  });

  it('quotes on the images the request brought, so Auto prices the model that will run', async () => {
    const estimateGenerationCredits = vi.fn().mockResolvedValue({
      credits: 40,
      isAvailable: true,
      modelKey: MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V4,
    });

    renderGenerationActionCard(
      <GenerationActionCard
        action={{
          generationParams: {
            prompt: 'The bottle turns from the first picture to the last.',
            references: [testId('first-frame')],
          },
          generationType: 'video',
          id: 'action-first-frame',
          title: 'Generate Video',
          type: 'generation_action_card',
        }}
        apiService={createApiServiceMock({ estimateGenerationCredits })}
        onUiAction={vi.fn().mockResolvedValue(undefined)}
      />,
    );

    await waitFor(
      () =>
        expect(estimateGenerationCredits).toHaveBeenLastCalledWith(
          expect.objectContaining({ category: 'video', hasImageInput: true }),
          expect.any(AbortSignal),
        ),
      { timeout: 2000 },
    );
  });

  it('keeps the priority the card opened on when the user goes back to Auto', async () => {
    const videoModel = createModel({
      category: ModelCategory.VIDEO,
      key: MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V4,
      label: 'Kling',
    });
    const estimateGenerationCredits = vi.fn().mockResolvedValue({
      credits: 40,
      isAvailable: true,
      modelKey: videoModel.key,
    });

    renderGenerationActionCard(
      <GenerationActionCard
        action={{
          generationParams: {
            prioritize: 'balanced',
            prompt: 'A slow push-in on the bottle.',
          },
          generationType: 'video',
          id: 'action-balanced-auto',
          title: 'Generate Video',
          type: 'generation_action_card',
        }}
        apiService={createApiServiceMock({
          estimateGenerationCredits,
          models: [videoModel],
        })}
        onUiAction={vi.fn().mockResolvedValue(undefined)}
      />,
    );

    await waitFor(() =>
      expect(capturedPickerProps.onChange).toBeTypeOf('function'),
    );
    act(() => {
      capturedPickerProps.onChange?.({
        choiceId: '',
        modelKey: videoModel.key,
      });
    });
    await waitFor(
      () =>
        expect(estimateGenerationCredits.mock.lastCall?.[0].modelKey).toBe(
          videoModel.key,
        ),
      { timeout: 2000 },
    );

    act(() => {
      capturedPickerProps.onChange?.(AUTO_SELECTION);
    });
    await waitFor(
      () =>
        expect(
          estimateGenerationCredits.mock.lastCall?.[0].autoSelectModel,
        ).toBe(true),
      { timeout: 2000 },
    );
    expect(estimateGenerationCredits.mock.lastCall?.[0]).toMatchObject({
      category: 'video',
      prioritize: 'balanced',
    });
  });

  it('restores a concrete generation model and 3x outputs after remount', async () => {
    const imageModel = createModel({
      key: MODEL_KEYS.REPLICATE_BLACK_FOREST_LABS_FLUX_2_DEV,
      label: 'Flux 2 Dev',
    });
    const action = {
      generationParams: {
        model: MODEL_KEYS.REPLICATE_GOOGLE_IMAGEN_4,
        prompt: 'SCENE: Professional boxing ring.',
      },
      generationType: 'image' as const,
      id: 'action-model-persist',
      title: 'Generate Image',
      type: 'generation_action_card' as const,
    };
    const apiService = createApiServiceMock({ models: [imageModel] });

    const first = renderGenerationActionCard(
      <GenerationActionCard action={action} apiService={apiService} />,
    );

    await waitFor(() => {
      expect(capturedPickerProps.onChange).toBeTypeOf('function');
    });

    act(() => {
      capturedPickerProps.onChange?.({
        choiceId: '',
        modelKey: MODEL_KEYS.REPLICATE_BLACK_FOREST_LABS_FLUX_2_DEV,
      });
    });
    fireEvent.click(await screen.findByRole('button', { name: '3x' }));

    await waitFor(() => {
      expect(capturedPickerProps.selection).toEqual({
        choiceId: '',
        modelKey: MODEL_KEYS.REPLICATE_BLACK_FOREST_LABS_FLUX_2_DEV,
      });
    });
    expect(
      screen.getByRole('button', { name: /number of outputs/i }),
    ).toHaveTextContent('3x');

    first.unmount();

    renderGenerationActionCard(
      <GenerationActionCard action={action} apiService={apiService} />,
    );

    await waitFor(() => {
      expect(capturedPickerProps.selection).toEqual({
        choiceId: '',
        modelKey: MODEL_KEYS.REPLICATE_BLACK_FOREST_LABS_FLUX_2_DEV,
      });
    });
    expect(
      screen.getByRole('button', { name: /number of outputs/i }),
    ).toHaveTextContent('3x');
  });

  it('starts on the model picked in the conversation, ahead of the one the request named', async () => {
    conversationChoices.pick('thread-1', 'image', {
      choiceId: '',
      modelKey: MODEL_KEYS.REPLICATE_BLACK_FOREST_LABS_FLUX_2_DEV,
    });
    writePreferredGenerationOutputs(3, {
      generationType: 'image',
      threadId: 'thread-1',
    });

    renderGenerationActionCard(
      <GenerationActionCard
        action={{
          generationParams: {
            model: MODEL_KEYS.REPLICATE_GOOGLE_IMAGEN_4,
            prompt: 'SCENE: Professional boxing ring.',
          },
          generationType: 'image',
          id: 'action-model-hydrate',
          title: 'Generate Image',
          type: 'generation_action_card',
        }}
        apiService={createApiServiceMock({
          models: [
            createModel({
              key: MODEL_KEYS.REPLICATE_BLACK_FOREST_LABS_FLUX_2_DEV,
              label: 'Flux 2 Dev',
            }),
          ],
        })}
      />,
    );

    await waitFor(() => {
      expect(capturedPickerProps.selection).toEqual({
        choiceId: '',
        modelKey: MODEL_KEYS.REPLICATE_BLACK_FOREST_LABS_FLUX_2_DEV,
      });
    });
    expect(
      screen.getByRole('button', { name: /number of outputs/i }),
    ).toHaveTextContent('3x');
  });

  it('shows no model picker and uses the named model over a hidden conversation choice until the person chooses models', async () => {
    const hidden = createModel({
      key: MODEL_KEYS.REPLICATE_BLACK_FOREST_LABS_FLUX_2_DEV,
      label: 'Flux 2 Dev',
    });
    const named = createModel({
      key: MODEL_KEYS.REPLICATE_GOOGLE_IMAGEN_4,
      label: 'Imagen 4',
    });
    brandState.personalSettings = { defaultImageModel: hidden.key };
    conversationChoices.pick('thread-1', 'image', {
      choiceId: '',
      modelKey: hidden.key,
    });
    const estimateGenerationCredits = vi.fn().mockResolvedValue({
      credits: 5,
      isAvailable: true,
      modelKey: named.key,
    });

    renderGenerationActionCard(
      <GenerationActionCard
        action={{
          generationParams: { model: named.key, prompt: 'A red bicycle' },
          generationType: 'image',
          id: 'action-picker-hidden',
          title: 'Generate Image',
          type: 'generation_action_card',
        }}
        apiService={createApiServiceMock({
          estimateGenerationCredits,
          models: [hidden, named],
        })}
      />,
    );

    await waitFor(() =>
      expect(estimateGenerationCredits.mock.lastCall?.[0].modelKey).toBe(
        named.key,
      ),
    );
    expect(screen.queryByTestId('model-choice-picker')).toBeNull();
  });

  it('keeps the generate form open while a run is in flight', async () => {
    const generateIngredient = vi.fn(() => new Promise(() => undefined));

    renderGenerationActionCard(
      <GenerationActionCard
        action={{
          generationParams: {
            model: MODEL_KEYS.REPLICATE_BLACK_FOREST_LABS_FLUX_SCHNELL,
            prompt: 'SCENE: Professional boxing ring.',
          },
          generationType: 'image',
          id: 'action-keep-open',
          title: 'Generate Image',
          type: 'generation_action_card',
        }}
        apiService={createApiServiceMock({
          generateIngredient,
          models: [
            createModel({
              key: MODEL_KEYS.REPLICATE_BLACK_FOREST_LABS_FLUX_SCHNELL,
              label: 'FLUX Schnell',
            }),
          ],
        })}
      />,
    );

    await clickGenerate('image');

    expect(
      await screen.findByRole('textbox', { name: 'Prompt' }),
    ).toBeInTheDocument();
    expect(
      screen.getAllByRole('button', { name: 'Stop generation' }).length,
    ).toBeGreaterThan(0);
  });

  it('retries generation with current state and marks the active thread as locally busy', async () => {
    const createPrompt = vi.fn().mockResolvedValue({ id: 'prompt-1' });
    const generateIngredient = vi
      .fn()
      .mockRejectedValueOnce(
        new Error(
          '500 - Request to https://api.replicate.com/v1/predictions failed with status 422 Unprocessable Entity: {"title":"Invalid version or not permitted","detail":"The specified version does not exist"}',
        ),
      )
      .mockResolvedValueOnce({
        id: 'image-1',
        url: 'https://cdn.test/image.png',
      });

    renderGenerationActionCard(
      <GenerationActionCard
        action={{
          generationParams: {
            model: MODEL_KEYS.GENFEED_AI_Z_IMAGE_TURBO,
            prompt: 'SCENE: Professional boxing ring.',
          },
          generationType: 'image',
          id: 'action-6',
          title: 'Generate Image',
          type: 'generation_action_card',
        }}
        apiService={createApiServiceMock({
          createPrompt,
          generateIngredient,
          models: [
            createModel({
              key: MODEL_KEYS.GENFEED_AI_Z_IMAGE_TURBO,
              label: 'Z-Image Turbo',
            }),
          ],
        })}
      />,
    );

    await clickGenerate('image');

    expect(
      await screen.findByText(
        /selected model is misconfigured or unavailable/i,
      ),
    ).toBeInTheDocument();
    expect(storeState.setThreadUiBusy).toHaveBeenCalledWith('thread-1', true);
    expect(storeState.setThreadUiBusy).toHaveBeenCalledWith('thread-1', false);

    // Primary Generate control must stay available after failure. The card
    // owns the error — do not add a second Try Again under it.
    expect(
      screen.getByRole('button', { name: /generate image/i }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: /try again/i }),
    ).not.toBeInTheDocument();

    await clickGenerate('image');

    await waitFor(() => {
      expect(generateIngredient).toHaveBeenCalledTimes(2);
    });

    expect(
      (await screen.findAllByRole('link', { name: 'View Library' })).length,
    ).toBeGreaterThan(0);
  });

  it('keeps Generate clickable after failure and clears the composer error', async () => {
    const generateIngredient = vi
      .fn()
      .mockRejectedValueOnce(new Error('Request failed with status code 401'))
      .mockResolvedValueOnce({
        id: 'image-2',
        url: 'https://cdn.test/image-2.png',
      });

    renderGenerationActionCard(
      <GenerationActionCard
        action={{
          generationParams: {
            model: MODEL_KEYS.REPLICATE_BLACK_FOREST_LABS_FLUX_SCHNELL,
            prompt: 'Broadcast newsroom crypto banner.',
          },
          generationType: 'image',
          id: 'action-generate-after-error',
          title: 'Generate Image',
          type: 'generation_action_card',
        }}
        apiService={createApiServiceMock({
          generateIngredient,
          models: [
            createModel({
              key: MODEL_KEYS.REPLICATE_BLACK_FOREST_LABS_FLUX_SCHNELL,
              label: 'FLUX Schnell',
            }),
          ],
        })}
      />,
    );

    await clickGenerate('image');

    expect(
      await screen.findByText(/provider authentication failed/i),
    ).toBeInTheDocument();
    expect(storeState.setError).toHaveBeenCalledWith(null);
    storeState.setError.mockClear();

    const generateAgain = screen.getByRole('button', {
      name: /generate image/i,
    });
    fireEvent.click(generateAgain);

    await waitFor(() => {
      expect(generateIngredient).toHaveBeenCalledTimes(2);
    });
    expect(storeState.setError).toHaveBeenCalledTimes(1);
    expect(storeState.setError).toHaveBeenCalledWith(null);
    expect(
      (await screen.findAllByRole('link', { name: 'View Library' })).length,
    ).toBeGreaterThan(0);
  });

  it('retries a transient failure from its error card with the same generation settings', async () => {
    const generateIngredient = vi
      .fn()
      .mockRejectedValueOnce(new Error('Request failed with status code 503'))
      .mockResolvedValueOnce({
        id: 'image-2',
        url: 'https://cdn.test/image-2.png',
      });

    renderGenerationActionCard(
      <GenerationActionCard
        action={{
          generationParams: {
            model: MODEL_KEYS.REPLICATE_BLACK_FOREST_LABS_FLUX_SCHNELL,
            prompt: 'Broadcast newsroom crypto banner.',
          },
          generationType: 'image',
          id: 'action-retry-transient-error',
          title: 'Generate Image',
          type: 'generation_action_card',
        }}
        apiService={createApiServiceMock({
          generateIngredient,
          models: [
            createModel({
              key: MODEL_KEYS.REPLICATE_BLACK_FOREST_LABS_FLUX_SCHNELL,
              label: 'FLUX Schnell',
            }),
          ],
        })}
      />,
    );

    await clickGenerate('image');

    expect(
      await screen.findByText(/temporarily unavailable/i),
    ).toBeInTheDocument();
    expect(generateIngredient).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));

    await waitFor(() => {
      expect(generateIngredient).toHaveBeenCalledTimes(2);
    });
    expect(generateIngredient.mock.calls[1]?.slice(0, 2)).toEqual(
      generateIngredient.mock.calls[0]?.slice(0, 2),
    );
    expect(
      (await screen.findAllByRole('link', { name: 'View Library' })).length,
    ).toBeGreaterThan(0);
  });

  it('keeps Generate clickable when the composer UI action reports failure', async () => {
    storeState.error =
      'Failed to respond to UI action: 401 - The model provider rejected the credentials for this request.';
    const onUiAction = vi.fn().mockResolvedValue(false);

    renderGenerationActionCard(
      <GenerationActionCard
        action={{
          generationParams: {
            prompt:
              'Cinematic vertical portrait of Elon Musk heading into space.',
          },
          generationType: 'image',
          id: 'action-ui-action-401',
          title: 'Generate Image',
          type: 'generation_action_card',
        }}
        apiService={createApiServiceMock()}
        onUiAction={onUiAction}
      />,
    );

    await clickGenerate('image');

    expect(
      await screen.findByText(/provider authentication failed/i),
    ).toBeInTheDocument();
    expect(screen.queryByText(/^Done$/)).not.toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: /generate image/i }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: /try again/i }),
    ).not.toBeInTheDocument();
    expect(storeState.setError).toHaveBeenCalledWith(null);

    copyToClipboard.mockClear();
    fireEvent.click(screen.getByRole('button', { name: 'Copy error' }));
    await waitFor(() => {
      expect(copyToClipboard).toHaveBeenCalled();
    });
    expect(String(copyToClipboard.mock.calls[0]?.[0])).toContain(
      '## Agent run failure',
    );
    expect(String(copyToClipboard.mock.calls[0]?.[0])).toContain(
      'Failed to respond to UI action: 401',
    );
  });

  it('stays generating, not done, when the UI action is accepted but unconfirmed', async () => {
    const onUiAction = acceptingUiAction();

    renderGenerationActionCard(
      <GenerationActionCard
        action={{
          generationParams: { prompt: 'A lighthouse at dusk.' },
          generationType: 'image',
          id: 'action-ui-action-pending',
          title: 'Generate Image',
          type: 'generation_action_card',
        }}
        apiService={createApiServiceMock()}
        onUiAction={onUiAction}
      />,
    );

    await clickGenerate('image');
    await waitFor(() => {
      expect(onUiAction).toHaveBeenCalledWith(
        'confirm_generate_media',
        expect.objectContaining({ sourceActionId: 'action-ui-action-pending' }),
      );
    });
    await act(async () => {
      await onUiAction.mock.results[0]?.value;
    });

    expect(screen.queryByText(/^Done$/)).not.toBeInTheDocument();
    expect(
      screen.getAllByRole('button', { name: 'Stop generation' }).length,
    ).toBeGreaterThan(0);
  });

  it.each([
    ['completes', 'completed' as const],
    ['fails', 'failed' as const],
  ])(
    'settles a pending generation when its run %s later',
    async (_label, status) => {
      const onUiAction = acceptingUiAction();
      const card = () => (
        <GenerationActionCard
          action={{
            generationParams: { prompt: 'A lighthouse at dusk.' },
            generationType: 'image',
            id: 'action-generation-late',
            title: 'Generate Image',
            type: 'generation_action_card',
          }}
          apiService={createApiServiceMock()}
          onUiAction={onUiAction}
        />
      );
      const { rerender } = renderGenerationActionCard(card());

      await clickGenerate('image');
      await act(async () => {
        await onUiAction.mock.results[0]?.value;
      });
      expect(
        screen.getAllByRole('button', { name: 'Stop generation' }).length,
      ).toBeGreaterThan(0);

      setGenerationRun(
        'confirm_generate_media',
        'action-generation-late',
        status,
        status === 'failed'
          ? 'Provider unavailable for this model.'
          : undefined,
      );
      // The mocked store does not notify subscribers; re-render to read it.
      rerender(card());

      if (status === 'completed') {
        expect(await screen.findByText(/^Done$/)).toBeInTheDocument();
      } else {
        expect(
          await screen.findByText(/Provider unavailable for this model/),
        ).toBeInTheDocument();
        expect(screen.queryByText(/^Done$/)).not.toBeInTheDocument();
      }
    },
  );

  it('keeps a pending decline in flight without marking the review declined', async () => {
    const onUiAction = acceptingUiAction();

    renderGenerationActionCard(
      <GenerationActionCard
        action={{
          generationParams: { prompt: 'A lighthouse at dusk.' },
          generationType: 'image',
          id: 'action-decline-pending',
          title: 'Generate Image',
          type: 'generation_action_card',
        }}
        apiService={createApiServiceMock()}
        onUiAction={onUiAction}
      />,
    );

    fireEvent.click(
      await screen.findByRole('button', { name: 'Decline this generation' }),
    );
    await act(async () => {
      await onUiAction.mock.results[0]?.value;
    });

    expect(
      screen.queryByText('Declined — no credits were charged.'),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Decline this generation' }),
    ).not.toBeInTheDocument();
    expect(storeState.setError).not.toHaveBeenCalledWith(
      'Failed to decline generation. Try again.',
    );
  });

  it('shows a generation still running after the card remounts, then settles it', async () => {
    setGenerationRun('confirm_generate_media', 'action-remount', 'pending');
    const card = () => (
      <GenerationActionCard
        action={{
          generationParams: { prompt: 'A lighthouse at dusk.' },
          generationType: 'image',
          id: 'action-remount',
          title: 'Generate Image',
          type: 'generation_action_card',
        }}
        apiService={createApiServiceMock()}
        onUiAction={vi.fn()}
      />
    );

    const first = renderGenerationActionCard(card());
    await waitFor(() => {
      expect(
        screen.getAllByRole('button', { name: 'Stop generation' }).length,
      ).toBeGreaterThan(0);
    });
    first.unmount();

    const second = renderGenerationActionCard(card());
    await waitFor(() => {
      expect(
        screen.getAllByRole('button', { name: 'Stop generation' }).length,
      ).toBeGreaterThan(0);
    });
    expect(screen.queryByText(/^Done$/)).not.toBeInTheDocument();

    setGenerationRun('confirm_generate_media', 'action-remount', 'completed');
    second.rerender(card());

    expect(await screen.findByText(/^Done$/)).toBeInTheDocument();
  });

  it('lets the operator collapse a failed generation card by hand', async () => {
    storeState.error =
      'Failed to respond to UI action: 401 - The model provider rejected the credentials for this request.';
    const onUiAction = vi.fn().mockResolvedValue(false);

    renderGenerationActionCard(
      <GenerationActionCard
        action={{
          generationParams: {
            prompt: 'Cinematic launch-day moment at a coastal spaceport.',
          },
          generationType: 'image',
          id: 'action-collapse-after-error',
          title: 'Generate Image',
          type: 'generation_action_card',
        }}
        apiService={createApiServiceMock()}
        onUiAction={onUiAction}
      />,
    );

    await clickGenerate('image');
    expect(
      await screen.findByText(/provider authentication failed/i),
    ).toBeInTheDocument();

    fireEvent.click(
      screen.getByRole('button', { name: 'Collapse generation card' }),
    );

    expect(
      screen.queryByText(/provider authentication failed/i),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('textbox', { name: 'Prompt' }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: /generate image/i }),
    ).not.toBeInTheDocument();
    expect(screen.getByText('Failed')).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Expand generation card' }),
    ).toBeInTheDocument();
  });

  it('routes composer selections and enhancement through the persisted thread UI action', async () => {
    const onUiAction = vi.fn().mockResolvedValue(undefined);

    renderGenerationActionCard(
      <GenerationActionCard
        action={{
          generationParams: {
            aspectRatio: '9:16',
            prompt: 'Editorial portrait with restrained studio lighting.',
            requestedSkillSlugs: ['cinema'],
            harness: false,
          },
          generationType: 'image',
          id: 'action-7',
          title: 'Generate Image',
          type: 'generation_action_card',
        }}
        apiService={createApiServiceMock()}
        onUiAction={onUiAction}
      />,
    );

    await clickGenerate('image');

    await waitFor(() => {
      expect(onUiAction).toHaveBeenCalledWith(
        'confirm_generate_media',
        expect.objectContaining({
          aspectRatio: '9:16',
          generationType: 'image',
          prompt: 'Editorial portrait with restrained studio lighting.',
          sourceActionId: 'action-7',
          requestedSkillSlugs: ['cinema'],
          harness: false,
        }),
      );
    });
  });

  it('aborts the in-flight generate request when Stop is pressed', async () => {
    let rejectGenerate: ((reason?: unknown) => void) | undefined;
    const generateIngredient = vi.fn(
      (_type: unknown, _body: unknown, signal?: AbortSignal) =>
        new Promise((_resolve, reject) => {
          rejectGenerate = reject;
          signal?.addEventListener('abort', () => {
            const error = new Error('The operation was aborted');
            error.name = 'AbortError';
            reject(error);
          });
        }),
    );

    renderGenerationActionCard(
      <GenerationActionCard
        action={{
          generationParams: {
            prompt: 'A cinematic sunrise over the ocean.',
          },
          generationType: 'image',
          id: 'action-stop',
          title: 'Generate Image',
          type: 'generation_action_card',
        }}
        apiService={createApiServiceMock({ generateIngredient })}
      />,
    );

    await clickGenerate('image');

    fireEvent.click(
      (await screen.findAllByRole('button', { name: /stop generation/i }))[0],
    );

    await waitFor(() => {
      expect(
        screen.queryByRole('button', { name: /stop generation/i }),
      ).not.toBeInTheDocument();
      expect(
        screen.getByRole('button', { name: /generate image/i }),
      ).toBeInTheDocument();
    });
    expect(rejectGenerate).toBeDefined();
  });

  it('shows an allowlisted generate model and hides disabled catalog rows', async () => {
    const model = createModel({
      key: MODEL_KEYS.REPLICATE_GOOGLE_NANO_BANANA,
      label: 'Nano Banana',
    });
    const other = createModel({
      key: MODEL_KEYS.REPLICATE_BLACK_FOREST_LABS_FLUX_SCHNELL,
      label: 'FLUX',
    });
    brandState.organizationId = 'org_demo';
    brandState.settings = { enabledModelIds: [model.key, other.key] };
    const estimateGenerationCredits = vi.fn().mockResolvedValue({
      credits: 5,
      isAvailable: true,
      modelKey: model.key,
    });
    const apiService = createApiServiceMock({
      models: [model, other],
      estimateGenerationCredits,
    });
    const action = {
      id: 'removed-model',
      type: 'generation_action_card' as const,
      title: 'Image',
      generationType: 'image' as const,
      generationParams: { prompt: 'Portrait', model: model.key },
    };
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const view = renderGenerationActionCard(
      <GenerationActionCard action={action} apiService={apiService} />,
    );
    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: /generate image/i }),
      ).toBeEnabled(),
    );
    brandState.settings = { enabledModelIds: [other.key] };
    view.rerender(
      <GenerationActionCard action={action} apiService={apiService} />,
    );
    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: /generate image/i }),
      ).toBeDisabled(),
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(450);
    });
    expect(
      estimateGenerationCredits.mock.calls.every(
        (call) => call[0].modelKey === model.key,
      ),
    ).toBe(true);
  });

  it('starts on the saved default model, and Auto still routes', async () => {
    const saved = createModel({
      key: MODEL_KEYS.REPLICATE_GOOGLE_NANO_BANANA,
      label: 'Nano Banana',
    });
    const other = createModel({
      key: MODEL_KEYS.REPLICATE_BLACK_FOREST_LABS_FLUX_SCHNELL,
      label: 'FLUX',
    });
    brandState.organizationId = 'org_demo';
    brandState.settings = {
      defaultImageModel: saved.key,
      enabledModelIds: [saved.key, other.key],
    };
    const estimateGenerationCredits = vi.fn().mockResolvedValue({
      credits: 5,
      isAvailable: true,
      modelKey: saved.key,
    });
    renderGenerationActionCard(
      <GenerationActionCard
        action={{
          generationParams: { prompt: 'Portrait' },
          generationType: 'image',
          id: 'saved-default',
          title: 'Image',
          type: 'generation_action_card',
        }}
        apiService={createApiServiceMock({
          estimateGenerationCredits,
          models: [saved, other],
        })}
      />,
    );

    await waitFor(() =>
      expect(capturedPickerProps.selection).toEqual({
        choiceId: '',
        modelKey: saved.key,
      }),
    );
    await waitFor(() => expect(estimateGenerationCredits).toHaveBeenCalled());
    expect(
      estimateGenerationCredits.mock.calls.map(([input]) => input.modelKey),
    ).toEqual([saved.key]);

    act(() => {
      capturedPickerProps.onChange?.(AUTO_SELECTION);
    });
    await waitFor(() =>
      expect(estimateGenerationCredits.mock.lastCall?.[0]).toMatchObject({
        autoSelectModel: true,
        modelKey: undefined,
      }),
    );
  });

  it("starts on and quotes the member's own default over the organization's", async () => {
    const organizationModel = createModel({
      key: MODEL_KEYS.REPLICATE_GOOGLE_NANO_BANANA,
      label: 'Nano Banana',
    });
    const mine = createModel({
      key: MODEL_KEYS.REPLICATE_BLACK_FOREST_LABS_FLUX_SCHNELL,
      label: 'FLUX',
    });
    brandState.organizationId = 'org_demo';
    brandState.settings = {
      defaultImageModel: organizationModel.key,
      enabledModelIds: [organizationModel.key, mine.key],
    };
    brandState.personalSettings = {
      defaultImageModel: mine.key,
      isAdvancedMode: true,
    };
    const estimateGenerationCredits = vi.fn().mockResolvedValue({
      credits: 5,
      isAvailable: true,
      modelKey: mine.key,
    });
    renderGenerationActionCard(
      <GenerationActionCard
        action={{
          generationParams: { prompt: 'Portrait' },
          generationType: 'image',
          id: 'personal-default',
          title: 'Image',
          type: 'generation_action_card',
        }}
        apiService={createApiServiceMock({
          estimateGenerationCredits,
          models: [organizationModel, mine],
        })}
      />,
    );

    await waitFor(() =>
      expect(estimateGenerationCredits.mock.lastCall?.[0].modelKey).toBe(
        mine.key,
      ),
    );
    expect(capturedPickerProps.selection).toEqual({
      choiceId: '',
      modelKey: mine.key,
    });
  });

  describe('picking a result instead of a model', () => {
    const cheapImage = createModel({
      cost: 4,
      key: MODEL_KEYS.REPLICATE_BLACK_FOREST_LABS_FLUX_SCHNELL,
      label: 'Cheap image',
      lifecycle: ModelLifecycle.RECOMMENDED,
      qualityTier: QualityTier.STANDARD,
    });
    const sharpImage = createModel({
      cost: 12,
      key: MODEL_KEYS.REPLICATE_GOOGLE_NANO_BANANA,
      label: 'Sharp image',
      lifecycle: ModelLifecycle.RECOMMENDED,
      qualityTier: QualityTier.HIGH,
    });
    const imageAction = {
      generationParams: { prompt: 'Portrait' },
      generationType: 'image' as const,
      id: 'result-image',
      title: 'Generate Image',
      type: 'generation_action_card' as const,
    };
    const hd: ModelChoiceSelection = { choiceId: 'hd', modelKey: '' };

    async function pick(selection: ModelChoiceSelection): Promise<void> {
      await waitFor(() => {
        expect(capturedPickerProps.models?.length).toBeGreaterThan(0);
      });
      act(() => {
        capturedPickerProps.onChange?.(selection);
      });
      await waitFor(() => {
        expect(capturedPickerProps.selection).toEqual(selection);
      });
    }

    it('quotes and generates with the model behind the result', async () => {
      const estimateGenerationCredits = vi
        .fn()
        .mockImplementation(async (input: { modelKey?: string }) => ({
          credits: input.modelKey === sharpImage.key ? 12 : 4,
          isAvailable: true,
          modelKey: input.modelKey ?? cheapImage.key,
        }));
      const onUiAction = vi.fn().mockResolvedValue(undefined);
      renderGenerationActionCard(
        <GenerationActionCard
          action={imageAction}
          apiService={createApiServiceMock({
            estimateGenerationCredits,
            models: [cheapImage, sharpImage],
          })}
          onUiAction={onUiAction}
        />,
      );

      await pick(hd);
      await waitFor(() =>
        expect(estimateGenerationCredits.mock.lastCall?.[0].modelKey).toBe(
          sharpImage.key,
        ),
      );
      await clickGenerate('image');

      await waitFor(() =>
        expect(onUiAction).toHaveBeenCalledWith(
          'confirm_generate_media',
          expect.objectContaining({ model: sharpImage.key }),
        ),
      );
    });

    it('keeps the result for this conversation only, and follows a newer model', async () => {
      const first = renderGenerationActionCard(
        <GenerationActionCard
          action={imageAction}
          apiService={createApiServiceMock({
            models: [cheapImage, sharpImage],
          })}
        />,
      );
      await pick(hd);
      first.unmount();

      const newerSharpImage = createModel({
        ...sharpImage,
        createdAt: '2026-06-01',
        key: MODEL_KEYS.REPLICATE_BLACK_FOREST_LABS_FLUX_2_DEV,
        label: 'Newer sharp image',
      });
      const estimateGenerationCredits = vi.fn().mockResolvedValue({
        credits: 14,
        isAvailable: true,
        modelKey: newerSharpImage.key,
      });
      const second = renderGenerationActionCard(
        <GenerationActionCard
          action={imageAction}
          apiService={createApiServiceMock({
            estimateGenerationCredits,
            models: [cheapImage, sharpImage, newerSharpImage],
          })}
        />,
      );
      await waitFor(() =>
        expect(estimateGenerationCredits.mock.lastCall?.[0].modelKey).toBe(
          newerSharpImage.key,
        ),
      );
      expect(capturedPickerProps.selection).toEqual(hd);
      second.unmount();

      storeState.activeThreadId = 'thread-2';
      renderGenerationActionCard(
        <GenerationActionCard
          action={imageAction}
          apiService={createApiServiceMock({
            models: [cheapImage, sharpImage],
          })}
        />,
      );
      await waitFor(() =>
        expect(capturedPickerProps.selection).toEqual(AUTO_SELECTION),
      );
    });

    it('falls back to the saved default when no model serves the result', async () => {
      brandState.organizationId = 'org_demo';
      brandState.settings = {
        defaultImageModel: cheapImage.key,
        enabledModelIds: [cheapImage.key],
      };
      conversationChoices.pick('thread-1', 'image', hd);
      const estimateGenerationCredits = vi.fn().mockResolvedValue({
        credits: 4,
        isAvailable: true,
        modelKey: cheapImage.key,
      });
      renderGenerationActionCard(
        <GenerationActionCard
          action={imageAction}
          apiService={createApiServiceMock({
            estimateGenerationCredits,
            models: [cheapImage, sharpImage],
          })}
        />,
      );
      await waitFor(() => expect(estimateGenerationCredits).toHaveBeenCalled());
      expect(
        estimateGenerationCredits.mock.calls.map(([input]) => input.modelKey),
      ).toEqual([cheapImage.key]);
      expect(capturedPickerProps.selection).toEqual({
        choiceId: '',
        modelKey: cheapImage.key,
      });
    });

    it('renders a Draft video in one go, with no pilot before it', async () => {
      const onUiAction = vi.fn().mockResolvedValue(undefined);
      const draftVideo = createModel({
        category: ModelCategory.VIDEO,
        cost: 35,
        durations: [5, 10],
        key: MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V2_6,
        label: 'Draft video',
        lifecycle: ModelLifecycle.RECOMMENDED,
        qualityTier: QualityTier.STANDARD,
      });
      renderGenerationActionCard(
        <GenerationActionCard
          action={{
            generationParams: { duration: 10, prompt: 'Neon rain.' },
            generationType: 'video',
            id: 'result-video',
            title: 'Generate Video',
            type: 'generation_action_card',
          }}
          apiService={createApiServiceMock({ models: [draftVideo] })}
          onUiAction={onUiAction}
        />,
      );

      await pick({ choiceId: 'draft', modelKey: '' });
      await clickGenerate('video');

      await waitFor(() => expect(onUiAction).toHaveBeenCalled());
      const [, payload] = onUiAction.mock.lastCall ?? [];
      expect(payload).toMatchObject({ duration: 10, model: draftVideo.key });
      expect(payload).not.toHaveProperty('isDraft');
    });

    describe('a finished draft', () => {
      const draft: ModelChoiceSelection = { choiceId: 'draft', modelKey: '' };
      const makeHd = { name: /^Make it in HD/ };

      /** Generates the action on the given choice and lets its run complete. */
      async function finishRun({
        action = imageAction,
        estimateGenerationCredits = vi
          .fn()
          .mockImplementation(async (input: { modelKey?: string }) => ({
            credits: input.modelKey === sharpImage.key ? 12 : 4,
            isAvailable: true,
            modelKey: input.modelKey ?? cheapImage.key,
          })),
        models = [cheapImage, sharpImage],
        selection = draft,
      }: {
        action?: ComponentProps<typeof GenerationActionCard>['action'];
        estimateGenerationCredits?: Mock;
        models?: IModel[];
        selection?: ModelChoiceSelection;
      } = {}) {
        const onUiAction = acceptingUiAction();
        const apiService = createApiServiceMock({
          estimateGenerationCredits,
          models,
        });
        const card = () => (
          <GenerationActionCard
            action={action}
            apiService={apiService}
            onUiAction={onUiAction}
          />
        );
        const { rerender } = renderGenerationActionCard(card());
        const settle = async (status: 'completed' | 'failed') => {
          await act(async () => {
            await onUiAction.mock.results.at(-1)?.value;
          });
          setGenerationRun(
            'confirm_generate_media',
            action.id,
            status,
            status === 'failed' ? 'status code 503' : undefined,
          );
          rerender(card());
        };
        await pick(selection);
        expect(screen.queryByRole('button', makeHd)).toBeNull();
        await clickGenerate(
          action.generationType === 'video' ? 'video' : 'image',
        );
        await waitFor(() => expect(onUiAction).toHaveBeenCalledOnce());
        await settle('completed');
        expect(await screen.findByText(/^Done$/)).toBeInTheDocument();
        return { estimateGenerationCredits, onUiAction, settle };
      }

      it('makes the same request in HD', async () => {
        const { onUiAction } = await finishRun();

        fireEvent.click(
          await screen.findByRole('button', {
            name: 'Make it in HD',
          }),
        );
        await waitFor(() => expect(onUiAction).toHaveBeenCalledTimes(2));

        const [draftRun, hdRun] = onUiAction.mock.calls.map(
          ([, payload]) => payload,
        );
        expect(draftRun).toMatchObject({ model: cheapImage.key });
        expect(hdRun).toEqual({ ...draftRun, model: sharpImage.key });
        // Only this card moved to HD: the next request is a draft again.
        expect(conversationChoices.read('thread-1').image).toEqual(draft);
      });

      it('retries a failed HD run in HD', async () => {
        const { estimateGenerationCredits, onUiAction, settle } =
          await finishRun();
        fireEvent.click(await screen.findByRole('button', makeHd));
        await waitFor(() => expect(onUiAction).toHaveBeenCalledTimes(2));
        // The card quotes its new settings like any change of settings.
        await waitFor(() =>
          expect(
            estimateGenerationCredits.mock.calls.filter(
              ([input]) => input.modelKey === sharpImage.key,
            ),
          ).toHaveLength(2),
        );
        await settle('failed');

        expect(screen.queryByRole('button', makeHd)).toBeNull();
        fireEvent.click(await screen.findByRole('button', { name: 'Retry' }));
        await waitFor(() => expect(onUiAction).toHaveBeenCalledTimes(3));
        expect(onUiAction.mock.lastCall?.[1]).toMatchObject({
          model: sharpImage.key,
        });
      });

      it('says how long the HD video is when its model has other lengths', async () => {
        const video = {
          category: ModelCategory.VIDEO,
          lifecycle: ModelLifecycle.RECOMMENDED,
        };
        const draftVideo = createModel({
          ...video,
          cost: 35,
          durations: [5, 10],
          key: MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V2_6,
          label: 'Draft video',
          qualityTier: QualityTier.STANDARD,
        });
        const sharpVideo = createModel({
          ...video,
          cost: 80,
          defaultDuration: 8,
          durations: [4, 8],
          key: MODEL_KEYS.REPLICATE_GOOGLE_VEO_3_1,
          label: 'Sharp video',
          qualityTier: QualityTier.HIGH,
        });
        const { onUiAction } = await finishRun({
          action: {
            generationParams: { duration: 10, prompt: 'Neon rain.' },
            generationType: 'video',
            id: 'result-video',
            title: 'Generate Video',
            type: 'generation_action_card',
          },
          estimateGenerationCredits: vi
            .fn()
            .mockImplementation(
              async (input: { duration?: number; modelKey?: string }) => ({
                credits: (input.duration ?? 0) * 10,
                isAvailable: true,
                modelKey: input.modelKey ?? draftVideo.key,
              }),
            ),
          models: [draftVideo, sharpVideo],
        });

        fireEvent.click(
          await screen.findByRole('button', {
            name: 'Make it in HD, 8s',
          }),
        );
        await waitFor(() => expect(onUiAction).toHaveBeenCalledTimes(2));
        const hdRun = onUiAction.mock.lastCall?.[1];
        expect(hdRun).toMatchObject({ duration: 8, model: sharpVideo.key });
        // The draft was the preview, so HD is not previewed again.
        expect(hdRun).not.toHaveProperty('isDraft');
      });

      it.each([
        ['nothing is sharper', { models: [cheapImage] }],
        ['it was already made in HD', { selection: hd }],
        [
          'HD has no price',
          {
            estimateGenerationCredits: vi
              .fn()
              .mockImplementation(async (input: { modelKey?: string }) =>
                input.modelKey === sharpImage.key
                  ? { isAvailable: false, reason: 'No price.' }
                  : { credits: 4, isAvailable: true, modelKey: cheapImage.key },
              ),
          },
        ],
        [
          'HD would change its shape',
          {
            action: {
              ...imageAction,
              generationParams: { aspectRatio: '16:9', prompt: 'Portrait' },
            },
            models: [cheapImage, { ...sharpImage, aspectRatios: ['1:1'] }],
          },
        ],
      ])('gets no HD offer when %s', async (_case, options) => {
        const { estimateGenerationCredits } = await finishRun(options);
        await act(async () => {
          await Promise.all(
            estimateGenerationCredits.mock.results.map(({ value }) => value),
          );
        });
        expect(screen.queryByRole('button', makeHd)).toBeNull();
      });
    });
  });

  it('shows only enabled catalog rows in the model picker', async () => {
    const flux = createModel({
      key: MODEL_KEYS.REPLICATE_BLACK_FOREST_LABS_FLUX_SCHNELL,
      label: 'FLUX Schnell',
    });
    const kling = createModel({
      category: ModelCategory.VIDEO,
      key: MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V2_6,
      label: 'Kling 2.6',
    });
    const nanoBanana = createModel({
      key: MODEL_KEYS.REPLICATE_GOOGLE_NANO_BANANA,
      label: 'Nano Banana',
    });
    brandState.organizationId = 'org_demo';
    brandState.settings = { enabledModelIds: [nanoBanana.key] };

    renderGenerationActionCard(
      <GenerationActionCard
        action={{
          generationParams: {
            prompt: 'Editorial portrait with restrained studio lighting.',
          },
          generationType: 'image',
          id: 'action-allowlist-visible',
          title: 'Generate Image',
          type: 'generation_action_card',
        }}
        apiService={createApiServiceMock({
          models: [flux, kling, nanoBanana],
        })}
      />,
    );

    await waitFor(() => {
      expect(capturedPickerProps.models).toEqual([nanoBanana]);
    });
  });

  it('does not offer Auto, Flux, or Kling when the org allowlist is empty', async () => {
    const onUiAction = vi.fn().mockResolvedValue(undefined);
    brandState.organizationId = 'org_demo';
    brandState.settings = { enabledModelIds: [] };

    renderGenerationActionCard(
      <GenerationActionCard
        action={{
          generationParams: {
            prompt: 'Editorial portrait with restrained studio lighting.',
          },
          generationType: 'image',
          id: 'action-allowlist-empty',
          title: 'Generate Image',
          type: 'generation_action_card',
        }}
        apiService={createApiServiceMock({
          models: [
            createModel({
              key: MODEL_KEYS.REPLICATE_BLACK_FOREST_LABS_FLUX_SCHNELL,
              label: 'FLUX Schnell',
            }),
            createModel({
              category: ModelCategory.VIDEO,
              key: MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V2_6,
              label: 'Kling 2.6',
            }),
          ],
        })}
        onUiAction={onUiAction}
      />,
    );

    expect(
      await screen.findByRole('button', { name: /no models enabled/i }),
    ).toBeInTheDocument();
    expect(screen.queryByTestId('model-choice-picker')).not.toBeInTheDocument();
    expect(capturedPickerProps.models).toBeUndefined();

    const generate = screen.getByRole('button', { name: /generate image/i });
    expect(generate).toBeDisabled();
    fireEvent.click(generate);
    expect(onUiAction).not.toHaveBeenCalled();
  });

  it('generates a short video pilot first and waits for acceptance before the full run', async () => {
    const generateIngredient = vi
      .fn()
      .mockResolvedValueOnce({
        id: 'video-pilot-1',
        url: 'https://cdn.test/pilot.mp4',
      })
      .mockResolvedValueOnce({
        id: 'video-full-1',
        url: 'https://cdn.test/full.mp4',
      });

    renderGenerationActionCard(
      <GenerationActionCard
        action={{
          generationParams: {
            duration: 10,
            model: MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V2_6,
            prompt: 'A presenter walking through neon rain.',
          },
          generationType: 'video',
          id: 'action-video-pilot',
          title: 'Generate Video',
          type: 'generation_action_card',
        }}
        apiService={createApiServiceMock({
          generateIngredient,
          models: [
            createModel({
              category: ModelCategory.VIDEO,
              durations: [5, 10],
              key: MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V2_6,
              label: 'Kling 2.6',
            }),
          ],
        })}
      />,
    );

    await clickGenerate('video');

    await waitFor(() => {
      expect(generateIngredient).toHaveBeenCalledWith(
        'video',
        expect.objectContaining({ duration: 5 }),
        expect.any(AbortSignal),
      );
    });

    expect(
      await screen.findByText(
        'Review this 5s pilot before the full-length run',
      ),
    ).toBeInTheDocument();

    fireEvent.click(
      screen.getByRole('button', {
        name: 'Accept the pilot and generate the full-length video',
      }),
    );

    expect(generateIngredient).toHaveBeenCalledTimes(1);
    await clickGenerate('video');

    await waitFor(() => {
      expect(generateIngredient).toHaveBeenCalledTimes(2);
      expect(generateIngredient).toHaveBeenLastCalledWith(
        'video',
        expect.objectContaining({ duration: 10 }),
        expect.any(AbortSignal),
      );
    });
  });

  it('runs the full length on the pilot model when the conversation moves on meanwhile', async () => {
    const generateIngredient = vi.fn().mockResolvedValue({
      id: 'video-pilot-1',
      url: 'https://cdn.test/pilot.mp4',
    });
    const otherVideoModel = createModel({
      category: ModelCategory.VIDEO,
      durations: [5, 10],
      key: 'maker/other-video',
      label: 'Other Video',
    });

    renderGenerationActionCard(
      <GenerationActionCard
        action={{
          generationParams: {
            duration: 10,
            model: MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V2_6,
            prompt: 'A presenter walking through neon rain.',
          },
          generationType: 'video',
          id: 'action-video-pilot-model',
          title: 'Generate Video',
          type: 'generation_action_card',
        }}
        apiService={createApiServiceMock({
          generateIngredient,
          models: [
            createModel({
              category: ModelCategory.VIDEO,
              durations: [5, 10],
              key: MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V2_6,
              label: 'Kling 2.6',
            }),
            otherVideoModel,
          ],
        })}
      />,
    );

    await clickGenerate('video');
    await screen.findByText('Review this 5s pilot before the full-length run');
    act(() => {
      conversationChoices.pick('thread-1', 'video', {
        choiceId: '',
        modelKey: otherVideoModel.key,
      });
    });
    fireEvent.click(
      screen.getByRole('button', {
        name: 'Accept the pilot and generate the full-length video',
      }),
    );
    await clickGenerate('video');

    await waitFor(() => expect(generateIngredient).toHaveBeenCalledTimes(2));
    expect(generateIngredient).toHaveBeenLastCalledWith(
      'video',
      expect.objectContaining({
        duration: 10,
        model: MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V2_6,
      }),
      expect.any(AbortSignal),
    );
  });

  it('halts after three rejected video pilots and does not call the provider again', async () => {
    const generateIngredient = vi.fn().mockResolvedValue({
      id: 'video-pilot-1',
      url: 'https://cdn.test/pilot.mp4',
    });

    renderGenerationActionCard(
      <GenerationActionCard
        action={{
          generationParams: {
            duration: 10,
            model: MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V2_6,
            prompt: 'A presenter walking through neon rain.',
          },
          generationType: 'video',
          id: 'action-video-ceiling',
          title: 'Generate Video',
          type: 'generation_action_card',
        }}
        apiService={createApiServiceMock({
          generateIngredient,
          models: [
            createModel({
              category: ModelCategory.VIDEO,
              durations: [5, 10],
              key: MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V2_6,
              label: 'Kling 2.6',
            }),
          ],
        })}
      />,
    );

    for (let attempt = 1; attempt <= 3; attempt += 1) {
      await clickGenerate('video');
      fireEvent.click(
        await screen.findByRole('button', { name: 'Reject this pilot' }),
      );
    }

    expect(
      await screen.findByText(
        'Stopped after 3 rejected paid candidates. No further video generation will run for this clip.',
      ),
    ).toBeInTheDocument();
    expect(generateIngredient).toHaveBeenCalledTimes(3);
    expect(
      screen.queryByRole('button', { name: /generate video/i }),
    ).not.toBeInTheDocument();
  });

  describe('video draft first (#7727)', () => {
    const veo = createModel({
      category: ModelCategory.VIDEO,
      draftModelKeys: [MODEL_KEYS.REPLICATE_GOOGLE_VEO_3_1_LITE],
      durations: [5, 10],
      key: MODEL_KEYS.REPLICATE_GOOGLE_VEO_3_1,
      label: 'Veo 3.1',
    });
    const veoLite = createModel({
      category: ModelCategory.VIDEO,
      durations: [5, 10],
      key: MODEL_KEYS.REPLICATE_GOOGLE_VEO_3_1_LITE,
      label: 'Veo 3.1 Lite',
    });
    const credits: Record<string, number> = {
      [MODEL_KEYS.REPLICATE_GOOGLE_VEO_3_1]: 400,
      [MODEL_KEYS.REPLICATE_GOOGLE_VEO_3_1_LITE]: 60,
    };
    // A routed (Auto) quote resolves Veo 3.1; a pinned one echoes its model.
    const quoteByModel = () =>
      vi.fn().mockImplementation(async (input: { modelKey?: string }) => ({
        credits: credits[input.modelKey ?? veo.key],
        isAvailable: true,
        modelKey: input.modelKey ?? veo.key,
      }));
    const videoAction = (
      id: string,
      generationParams: Record<string, unknown> = {},
    ) => ({
      generationParams: {
        duration: 10,
        prompt: 'A presenter walking through neon rain.',
        resolution: '1080p',
        ...generationParams,
      },
      generationType: 'video' as const,
      id,
      title: 'Generate Video',
      type: 'generation_action_card' as const,
    });

    it('quotes and runs the draft first, then quotes and runs the full render on approval', async () => {
      const estimateGenerationCredits = quoteByModel();
      const generateIngredient = vi
        .fn()
        .mockResolvedValue({ id: 'video-1', url: 'https://cdn.test/v.mp4' });

      renderGenerationActionCard(
        <GenerationActionCard
          action={videoAction('action-draft-first', { model: veo.key })}
          apiService={createApiServiceMock({
            estimateGenerationCredits,
            generateIngredient,
            models: [veo, veoLite],
          })}
        />,
      );

      await clickGenerate('video');
      await screen.findByText(
        'Review this 5s pilot before the full-length run',
      );

      // The first quote and the first run are the draft: the Lite sibling,
      // its lowest resolution and its shortest length.
      expect(estimateGenerationCredits).toHaveBeenCalledWith(
        expect.objectContaining({
          duration: 5,
          modelKey: veoLite.key,
          resolution: '720p',
        }),
        expect.any(AbortSignal),
      );
      expect(generateIngredient).toHaveBeenCalledTimes(1);
      expect(generateIngredient.mock.calls[0]?.[1]).toMatchObject({
        duration: 5,
        isDraft: true,
        model: veoLite.key,
        resolution: '720p',
      });

      fireEvent.click(
        screen.getByRole('button', {
          name: 'Accept the pilot and generate the full-length video',
        }),
      );
      await clickGenerate('video');

      // The full render runs the requested settings, unflagged, quoted first.
      await waitFor(() => expect(generateIngredient).toHaveBeenCalledTimes(2));
      expect(estimateGenerationCredits).toHaveBeenLastCalledWith(
        expect.objectContaining({
          duration: 10,
          modelKey: veo.key,
          resolution: '1080p',
        }),
        expect.any(AbortSignal),
      );
      const fullBody = generateIngredient.mock.calls[1]?.[1];
      expect(fullBody).toMatchObject({
        duration: 10,
        model: veo.key,
        resolution: '1080p',
      });
      expect(fullBody).not.toHaveProperty('isDraft');
    });

    it('runs the full render at once when the request asks for it', async () => {
      const estimateGenerationCredits = quoteByModel();
      const generateIngredient = vi
        .fn()
        .mockResolvedValue({ id: 'video-1', url: 'https://cdn.test/v.mp4' });

      renderGenerationActionCard(
        <GenerationActionCard
          action={videoAction('action-full-render', {
            isDraft: false,
            model: veo.key,
          })}
          apiService={createApiServiceMock({
            estimateGenerationCredits,
            generateIngredient,
            models: [veo, veoLite],
          })}
        />,
      );

      await clickGenerate('video');

      await waitFor(() => expect(generateIngredient).toHaveBeenCalledTimes(1));
      const body = generateIngredient.mock.calls[0]?.[1];
      expect(body).toMatchObject({ duration: 10, model: veo.key });
      expect(body).not.toHaveProperty('isDraft');
      expect(
        screen.queryByText('Review this 5s pilot before the full-length run'),
      ).not.toBeInTheDocument();
    });

    it('drafts the model Auto routed to, and sends the draft for confirmation', async () => {
      const onUiAction = acceptingUiAction();

      renderGenerationActionCard(
        <GenerationActionCard
          action={videoAction('action-auto-draft')}
          apiService={createApiServiceMock({
            estimateGenerationCredits: quoteByModel(),
            models: [veo, veoLite],
          })}
          onUiAction={onUiAction}
        />,
      );

      await clickGenerate('video');

      expect(onUiAction).toHaveBeenCalledWith(
        'confirm_generate_media',
        expect.objectContaining({
          duration: 5,
          isDraft: true,
          model: veoLite.key,
          resolution: '720p',
        }),
      );
    });
  });

  it('shows the resolved model and no cost for an ordinary image review', async () => {
    const estimateGenerationCredits = vi.fn().mockResolvedValue({
      credits: 3,
      isAvailable: true,
      modelKey: 'provider/nano-banana',
    });

    renderGenerationActionCard(
      <GenerationActionCard
        action={{
          generationParams: { prompt: 'A portrait at golden hour.' },
          generationType: 'image',
          id: 'action-estimate-image',
          title: 'Generate Image',
          type: 'generation_action_card',
        }}
        apiService={createApiServiceMock({ estimateGenerationCredits })}
      />,
    );

    await waitFor(
      () => {
        expect(estimateGenerationCredits).toHaveBeenCalledWith(
          expect.objectContaining({
            aspectRatio: '1:1',
            category: 'image',
            prompt: 'A portrait at golden hour.',
          }),
          expect.any(AbortSignal),
        );
      },
      { timeout: 2000 },
    );

    expect(
      await screen.findByText('Model: provider/nano-banana', undefined, {
        timeout: 2000,
      }),
    ).toBeInTheDocument();
    // 3 of 100 left is an ordinary job, so its cost stays out of the way.
    expect(screen.queryByText(/usage/)).not.toBeInTheDocument();
  });

  it('lists the settings as text, without controls or a model, for someone the agent chooses for', async () => {
    brandState.personalSettings = { isAdvancedMode: false };
    const estimateGenerationCredits = vi.fn().mockResolvedValue({
      credits: 3,
      isAvailable: true,
      modelKey: 'provider/nano-banana',
    });

    renderGenerationActionCard(
      <GenerationActionCard
        action={{
          generationParams: {
            aspectRatio: '9:16',
            outputs: 2,
            prompt: 'A portrait at golden hour.',
          },
          generationType: 'image',
          id: 'action-quiet-image',
          title: 'Generate Image',
          type: 'generation_action_card',
        }}
        apiService={createApiServiceMock({ estimateGenerationCredits })}
      />,
    );

    await waitFor(() => expect(estimateGenerationCredits).toHaveBeenCalled(), {
      timeout: 2000,
    });
    expect(
      await screen.findByTestId('generation-settings-summary'),
    ).toHaveTextContent('9:16');
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
    expect(screen.queryByText(/nano-banana/)).not.toBeInTheDocument();
  });

  it('shows the resolved model and warns before an unusually large video', async () => {
    storeState.creditsRemaining = 20;
    const estimateGenerationCredits = vi.fn().mockResolvedValue({
      credits: 12,
      isAvailable: true,
      modelKey: 'provider/kling',
    });

    renderGenerationActionCard(
      <GenerationActionCard
        action={{
          generationParams: {
            duration: 10,
            model: MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V2_6,
            prompt: 'A presenter walking through neon rain.',
          },
          generationType: 'video',
          id: 'action-estimate-video',
          title: 'Generate Video',
          type: 'generation_action_card',
        }}
        apiService={createApiServiceMock({
          estimateGenerationCredits,
          models: [
            createModel({
              category: ModelCategory.VIDEO,
              durations: [5, 10],
              key: MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V2_6,
              label: 'Kling 2.6',
            }),
          ],
        })}
      />,
    );

    expect(
      await screen.findByText('Model: provider/kling', undefined, {
        timeout: 2000,
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByText('Uses about 60% of your remaining usage'),
    ).toBeInTheDocument();
  });

  it('shows "estimate unavailable" and blocks Generate', async () => {
    const estimateGenerationCredits = vi.fn().mockResolvedValue({
      credits: null,
      isAvailable: false,
      modelKey: null,
    });

    renderGenerationActionCard(
      <GenerationActionCard
        action={{
          generationParams: { prompt: 'A portrait at golden hour.' },
          generationType: 'image',
          id: 'action-estimate-unavailable',
          title: 'Generate Image',
          type: 'generation_action_card',
        }}
        apiService={createApiServiceMock({ estimateGenerationCredits })}
      />,
    );

    expect(
      await screen.findByText('Estimate unavailable', undefined, {
        timeout: 2000,
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: /generate image/i }),
    ).toBeDisabled();
  });

  it('treats a failed estimate request the same as isAvailable:false', async () => {
    const estimateGenerationCredits = vi
      .fn()
      .mockRejectedValue(new Error('network error'));

    renderGenerationActionCard(
      <GenerationActionCard
        action={{
          generationParams: { prompt: 'A portrait at golden hour.' },
          generationType: 'image',
          id: 'action-estimate-error',
          title: 'Generate Image',
          type: 'generation_action_card',
        }}
        apiService={createApiServiceMock({ estimateGenerationCredits })}
      />,
    );

    expect(
      await screen.findByText('Estimate unavailable', undefined, {
        timeout: 2000,
      }),
    ).toBeInTheDocument();
  });

  it('persists decline before ending the review without charge', async () => {
    const generateIngredient = vi.fn();
    const onUiAction = vi.fn();

    renderGenerationActionCard(
      <GenerationActionCard
        action={{
          generationParams: { prompt: 'A portrait at golden hour.' },
          generationType: 'image',
          id: 'action-decline',
          title: 'Generate Image',
          type: 'generation_action_card',
        }}
        apiService={createApiServiceMock({ generateIngredient })}
        onUiAction={onUiAction}
      />,
    );

    fireEvent.click(
      await screen.findByRole('button', { name: 'Decline this generation' }),
    );

    expect(
      await screen.findByText('Declined — no credits were charged.'),
    ).toBeInTheDocument();
    expect(generateIngredient).not.toHaveBeenCalled();
    expect(onUiAction).toHaveBeenCalledWith('decline_generate_media', {
      sourceActionId: 'action-decline',
    });
    expect(
      screen.queryByRole('button', { name: /generate image/i }),
    ).not.toBeInTheDocument();
  });

  it('does not render an Open in Studio control unless a handler is passed', async () => {
    renderGenerationActionCard(
      <GenerationActionCard
        action={{
          generationParams: { prompt: 'A portrait at golden hour.' },
          generationType: 'image',
          id: 'action-no-studio-slot',
          title: 'Generate Image',
          type: 'generation_action_card',
        }}
        apiService={createApiServiceMock()}
      />,
    );

    await screen.findByRole('textbox', { name: 'Prompt' });
    expect(
      screen.queryByRole('button', { name: /open this generation in studio/i }),
    ).not.toBeInTheDocument();
  });

  it('renders Open in Studio only when the #4670 extension slot is wired', async () => {
    const onOpenInStudio = vi.fn();
    const createStudioHandoff = vi.fn().mockResolvedValue({ id: 'handoff-1' });
    const estimateGenerationCredits = vi.fn().mockResolvedValue({
      credits: 3,
      isAvailable: true,
      modelKey: 'provider/nano-banana',
    });

    renderGenerationActionCard(
      <GenerationActionCard
        action={{
          generationParams: {
            prompt: 'A portrait at golden hour.',
            requestedSkillSlugs: ['cinema'],
            harness: true,
          },
          generationType: 'image',
          id: 'action-studio-slot',
          title: 'Generate Image',
          type: 'generation_action_card',
        }}
        apiService={createApiServiceMock({
          createStudioHandoff,
          estimateGenerationCredits,
        })}
        onOpenInStudio={onOpenInStudio}
      />,
    );

    fireEvent.click(
      await screen.findByRole('button', {
        name: 'Open this generation in Studio',
      }),
    );

    await waitFor(() => {
      expect(createStudioHandoff).toHaveBeenCalledWith(
        expect.objectContaining({
          modelKey: 'provider/nano-banana',
          prompt: 'A portrait at golden hour.',
          requestedSkillSlugs: ['cinema'],
          harness: true,
          type: 'image',
        }),
      );
    });
    expect(onOpenInStudio).toHaveBeenCalledTimes(1);
    expect(onOpenInStudio).toHaveBeenCalledWith(
      expect.stringContaining('handoff=handoff-1'),
    );
  });

  it('opens Studio at the brand-scoped path from a route with no brand segment (#4716 P0 — the org-level Agent workspace 404ed)', async () => {
    // `/:orgSlug/~/agent` (the canonical Agent workspace route) carries no
    // brand segment — `useOrgUrl().href` falls through to the org scope
    // there and would build `/org-1/~/playground?...`, a route that
    // does not exist (Studio generate only lives under a brand slug).
    // `activeHref` falls back to the context-selected brand instead.
    orgUrlParams.brandSlug = '';
    brandState.selectedBrand = { agentConfig: undefined, slug: 'brand-1' };
    const onOpenInStudio = vi.fn();
    const createStudioHandoff = vi
      .fn()
      .mockResolvedValue({ id: 'handoff-no-brand-route' });
    const estimateGenerationCredits = vi.fn().mockResolvedValue({
      credits: 3,
      isAvailable: true,
      modelKey: 'provider/nano-banana',
    });

    renderGenerationActionCard(
      <GenerationActionCard
        action={{
          generationParams: { prompt: 'A portrait at golden hour.' },
          generationType: 'image',
          id: 'action-studio-slot-no-brand-route',
          title: 'Generate Image',
          type: 'generation_action_card',
        }}
        apiService={createApiServiceMock({
          createStudioHandoff,
          estimateGenerationCredits,
        })}
        onOpenInStudio={onOpenInStudio}
      />,
    );

    fireEvent.click(
      await screen.findByRole('button', {
        name: 'Open this generation in Studio',
      }),
    );

    await waitFor(() => expect(onOpenInStudio).toHaveBeenCalledTimes(1));
    const [studioUrl] = onOpenInStudio.mock.calls[0] as [string];
    expect(studioUrl).toBe(
      '/test-org/brand-1/playground?handoff=handoff-no-brand-route',
    );
    expect(studioUrl).not.toContain('/~/');
  });

  it('surfaces a composer error instead of navigating when the handoff cannot be created', async () => {
    const onOpenInStudio = vi.fn();
    const createStudioHandoff = vi
      .fn()
      .mockRejectedValue(new Error('Handoff storage unavailable'));
    const estimateGenerationCredits = vi.fn().mockResolvedValue({
      credits: 3,
      isAvailable: true,
      modelKey: 'provider/nano-banana',
    });

    renderGenerationActionCard(
      <GenerationActionCard
        action={{
          generationParams: { prompt: 'A portrait at golden hour.' },
          generationType: 'image',
          id: 'action-studio-slot-failure',
          title: 'Generate Image',
          type: 'generation_action_card',
        }}
        apiService={createApiServiceMock({
          createStudioHandoff,
          estimateGenerationCredits,
        })}
        onOpenInStudio={onOpenInStudio}
      />,
    );

    fireEvent.click(
      await screen.findByRole('button', {
        name: 'Open this generation in Studio',
      }),
    );

    // The composer error is the shared thread-level store (`storeState.setError`
    // here, `useAgentChatStore` for real) — this file's mock doesn't feed that
    // back into a rendered banner, so assert the call the real store would
    // render from, same as the other composer-error tests in this file.
    await waitFor(() => {
      expect(storeState.setError).toHaveBeenCalledWith(
        'Failed to open in Studio. Try again.',
      );
    });
    expect(onOpenInStudio).not.toHaveBeenCalled();
  });

  it('carries the brand identity into an identity-generation handoff (#4717)', async () => {
    brandState.selectedBrand = {
      agentConfig: {
        defaultAvatarPhotoUrl: 'https://cdn.test/brand-portrait.png',
        defaultVoiceRef: {
          externalVoiceId: 'brand-voice-1',
          source: 'catalog',
        },
      },
      slug: 'test-brand',
    };
    const onOpenInStudio = vi.fn();
    const createStudioHandoff = vi
      .fn()
      .mockResolvedValue({ id: 'handoff-identity-1' });
    const estimateGenerationCredits = vi.fn().mockResolvedValue({
      credits: 3,
      isAvailable: true,
      modelKey: 'provider/nano-banana',
    });

    renderGenerationActionCard(
      <GenerationActionCard
        action={{
          generationParams: {
            prompt: 'Say this as the brand.',
            useIdentity: true,
          },
          generationType: 'video',
          id: 'action-studio-identity',
          title: 'Generate Video',
          type: 'generation_action_card',
        }}
        apiService={createApiServiceMock({
          createStudioHandoff,
          estimateGenerationCredits,
        })}
        onOpenInStudio={onOpenInStudio}
      />,
    );

    fireEvent.click(
      await screen.findByRole('button', {
        name: 'Open this generation in Studio',
      }),
    );

    await waitFor(() => {
      expect(createStudioHandoff).toHaveBeenCalledWith(
        expect.objectContaining({
          avatarPhotoUrl: 'https://cdn.test/brand-portrait.png',
          prompt: 'Say this as the brand.',
          type: 'avatar',
          useIdentity: true,
          voiceId: 'brand-voice-1',
        }),
      );
    });
    expect(onOpenInStudio).toHaveBeenCalledTimes(1);
  });

  it('still opens Studio when identity cannot be resolved, without inventing avatar or voice (#4717)', async () => {
    const onOpenInStudio = vi.fn();
    const createStudioHandoff = vi
      .fn()
      .mockResolvedValue({ id: 'handoff-identity-missing' });
    const estimateGenerationCredits = vi.fn().mockResolvedValue({
      credits: 3,
      isAvailable: true,
      modelKey: 'provider/nano-banana',
    });

    renderGenerationActionCard(
      <GenerationActionCard
        action={{
          generationParams: {
            prompt: 'Say this as the brand.',
            useIdentity: true,
          },
          generationType: 'video',
          id: 'action-studio-identity-missing',
          title: 'Generate Video',
          type: 'generation_action_card',
        }}
        apiService={createApiServiceMock({
          createStudioHandoff,
          estimateGenerationCredits,
        })}
        onOpenInStudio={onOpenInStudio}
      />,
    );

    fireEvent.click(
      await screen.findByRole('button', {
        name: 'Open this generation in Studio',
      }),
    );

    await waitFor(() => {
      expect(createStudioHandoff).toHaveBeenCalledWith(
        expect.objectContaining({
          prompt: 'Say this as the brand.',
          type: 'avatar',
          useIdentity: true,
        }),
      );
    });
    const [handoffBody] = createStudioHandoff.mock.calls[0] as [
      Record<string, unknown>,
    ];
    expect(handoffBody).not.toHaveProperty('avatarPhotoUrl');
    expect(handoffBody).not.toHaveProperty('voiceId');
    expect(onOpenInStudio).toHaveBeenCalledTimes(1);
  });

  it('does not attach identity to an ordinary image handoff', async () => {
    brandState.selectedBrand = {
      agentConfig: {
        defaultAvatarPhotoUrl: 'https://cdn.test/brand-portrait.png',
        defaultVoiceRef: {
          externalVoiceId: 'brand-voice-1',
          source: 'catalog',
        },
      },
      slug: 'test-brand',
    };
    const onOpenInStudio = vi.fn();
    const createStudioHandoff = vi.fn().mockResolvedValue({ id: 'handoff-1' });
    const estimateGenerationCredits = vi.fn().mockResolvedValue({
      credits: 3,
      isAvailable: true,
      modelKey: 'provider/nano-banana',
    });

    renderGenerationActionCard(
      <GenerationActionCard
        action={{
          generationParams: { prompt: 'A portrait at golden hour.' },
          generationType: 'image',
          id: 'action-studio-no-identity',
          title: 'Generate Image',
          type: 'generation_action_card',
        }}
        apiService={createApiServiceMock({
          createStudioHandoff,
          estimateGenerationCredits,
        })}
        onOpenInStudio={onOpenInStudio}
      />,
    );

    fireEvent.click(
      await screen.findByRole('button', {
        name: 'Open this generation in Studio',
      }),
    );

    await waitFor(() => {
      expect(createStudioHandoff).toHaveBeenCalledWith(
        expect.objectContaining({
          prompt: 'A portrait at golden hour.',
          type: 'image',
        }),
      );
    });
    const [handoffBody] = createStudioHandoff.mock.calls[0] as [
      Record<string, unknown>,
    ];
    expect(handoffBody).not.toHaveProperty('avatarPhotoUrl');
    expect(handoffBody).not.toHaveProperty('useIdentity');
    expect(handoffBody).not.toHaveProperty('voiceId');
  });

  it('offers reuse of generation settings on the completed result once generation finishes', async () => {
    const onOpenInStudio = vi.fn();
    const createStudioHandoff = vi
      .fn()
      .mockResolvedValue({ id: 'handoff-completed-1' });
    const generateIngredient = vi.fn().mockResolvedValue({
      id: 'image-completed-1',
      url: 'https://cdn.test/image-completed.png',
    });

    renderGenerationActionCard(
      <GenerationActionCard
        action={{
          generationParams: {
            model: MODEL_KEYS.GENFEED_AI_Z_IMAGE_TURBO,
            prompt: 'A neon skyline at dusk.',
          },
          generationType: 'image',
          id: 'action-studio-slot-done',
          title: 'Generate Image',
          type: 'generation_action_card',
        }}
        apiService={createApiServiceMock({
          createStudioHandoff,
          generateIngredient,
          models: [
            createModel({
              key: MODEL_KEYS.GENFEED_AI_Z_IMAGE_TURBO,
              label: 'Z-Image Turbo',
            }),
          ],
        })}
        onOpenInStudio={onOpenInStudio}
      />,
    );

    await clickGenerate('image');

    await waitFor(() => {
      expect(generateIngredient).toHaveBeenCalledTimes(1);
    });

    fireEvent.click(
      await screen.findByRole('button', { name: 'Reuse generation settings' }),
    );

    // The action pins an explicit model, so the handoff carries that pin
    // directly — the credit-estimate's resolved model only matters in Auto
    // mode (see the review-card test above).
    await waitFor(() => {
      expect(createStudioHandoff).toHaveBeenCalledWith(
        expect.objectContaining({
          modelKey: MODEL_KEYS.GENFEED_AI_Z_IMAGE_TURBO,
          prompt: 'A neon skyline at dusk.',
          type: 'image',
        }),
      );
    });
    expect(onOpenInStudio).toHaveBeenCalledTimes(1);
    expect(onOpenInStudio).toHaveBeenCalledWith(
      expect.stringContaining('handoff=handoff-completed-1'),
    );
  });

  it('does not offer reuse of generation settings on the completed result without a handler', async () => {
    const generateIngredient = vi.fn().mockResolvedValue({
      id: 'image-completed-2',
      url: 'https://cdn.test/image-completed-2.png',
    });

    renderGenerationActionCard(
      <GenerationActionCard
        action={{
          generationParams: {
            model: MODEL_KEYS.GENFEED_AI_Z_IMAGE_TURBO,
            prompt: 'A neon skyline at dusk.',
          },
          generationType: 'image',
          id: 'action-studio-slot-done-no-handler',
          title: 'Generate Image',
          type: 'generation_action_card',
        }}
        apiService={createApiServiceMock({
          generateIngredient,
          models: [
            createModel({
              key: MODEL_KEYS.GENFEED_AI_Z_IMAGE_TURBO,
              label: 'Z-Image Turbo',
            }),
          ],
        })}
      />,
    );

    await clickGenerate('image');

    await waitFor(() => {
      expect(generateIngredient).toHaveBeenCalledTimes(1);
    });
    expect(
      await screen.findAllByRole('link', { name: 'View Library' }),
    ).not.toHaveLength(0);
    expect(
      screen.queryByRole('button', { name: 'Reuse generation settings' }),
    ).not.toBeInTheDocument();
  });
  it('retains FLUX native resolution through the quote and generation request', async () => {
    const model = createModel({
      key: MODEL_KEYS.REPLICATE_BLACK_FOREST_LABS_FLUX_3_IMAGE,
      label: 'FLUX.3',
      maxOutputs: 1,
      aspectRatios: ['auto', '1:1'],
      defaultAspectRatio: 'auto',
    });
    const estimateGenerationCredits = vi.fn().mockResolvedValue({
      credits: 12,
      isAvailable: true,
      modelKey: model.key,
    });
    const generateIngredient = vi.fn().mockResolvedValue({
      id: 'flux-output',
      url: 'https://cdn.test/flux.jpg',
    });
    const apiService = createApiServiceMock({
      models: [model],
      estimateGenerationCredits,
      generateIngredient,
    });
    renderGenerationActionCard(
      <GenerationActionCard
        action={{
          id: 'flux-native-resolution',
          type: 'generation_action_card',
          title: 'Image',
          generationType: 'image',
          generationParams: {
            prompt: 'A landscape',
            model: model.key,
            resolution: '1.5k',
            aspectRatio: 'auto',
          },
        }}
        apiService={apiService}
      />,
    );
    await waitFor(() =>
      expect(estimateGenerationCredits).toHaveBeenCalledWith(
        expect.objectContaining({
          modelKey: model.key,
          resolution: '1.5k',
          outputs: 1,
        }),
        expect.anything(),
      ),
    );
    await clickGenerate('image');
    await waitFor(() => expect(generateIngredient).toHaveBeenCalled());
    expect(generateIngredient.mock.calls[0][1]).toMatchObject({
      model: model.key,
      resolution: '1.5k',
      aspectRatio: 'auto',
      outputs: 1,
    });
  });

  describe('card lifecycle (#9736)', () => {
    const videoPilotAction = (id: string) => ({
      generationParams: {
        duration: 10,
        model: MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V2_6,
        prompt: 'A presenter walking through neon rain.',
      },
      generationType: 'video' as const,
      id,
      title: 'Generate Video',
      type: 'generation_action_card' as const,
    });
    const videoModels = [
      createModel({
        category: ModelCategory.VIDEO,
        durations: [5, 10],
        key: MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V2_6,
        label: 'Kling 2.6',
      }),
    ];

    it('ends the full-length run after an accepted pilot as Done, not another pilot review', async () => {
      const generateIngredient = vi
        .fn()
        .mockResolvedValueOnce({
          id: 'video-pilot-1',
          url: 'https://cdn.test/pilot.mp4',
        })
        .mockResolvedValueOnce({
          id: 'video-full-1',
          url: 'https://cdn.test/full.mp4',
        });

      renderGenerationActionCard(
        <GenerationActionCard
          action={videoPilotAction('action-video-full-run')}
          apiService={createApiServiceMock({
            generateIngredient,
            models: videoModels,
          })}
        />,
      );

      await clickGenerate('video');
      fireEvent.click(
        await screen.findByRole('button', {
          name: 'Accept the pilot and generate the full-length video',
        }),
      );
      await clickGenerate('video');

      expect(await screen.findByText(/^Done$/)).toBeInTheDocument();
      expect(
        screen.queryByText('Review this 5s pilot before the full-length run'),
      ).not.toBeInTheDocument();
    });

    it('settles a video pilot accepted by the thread runtime into pilot review', async () => {
      const onUiAction = acceptingUiAction();
      const card = () => (
        <GenerationActionCard
          action={videoPilotAction('action-video-pilot-pending')}
          apiService={createApiServiceMock({ models: videoModels })}
          onUiAction={onUiAction}
        />
      );
      const { rerender } = renderGenerationActionCard(card());

      await clickGenerate('video');
      await act(async () => {
        await onUiAction.mock.results[0]?.value;
      });
      expect(onUiAction).toHaveBeenCalledWith(
        'confirm_generate_media',
        expect.objectContaining({ duration: 5 }),
      );

      setGenerationRun(
        'confirm_generate_media',
        'action-video-pilot-pending',
        'completed',
      );
      rerender(card());

      expect(
        await screen.findByText(
          'Review this 5s pilot before the full-length run',
        ),
      ).toBeInTheDocument();
      expect(screen.queryByText(/^Done$/)).not.toBeInTheDocument();
    });

    it('returns a finished image to the form when it is used as input', async () => {
      renderGenerationActionCard(
        <GenerationActionCard
          action={{
            generationParams: { prompt: 'A lighthouse at dusk.' },
            generationType: 'image',
            id: 'action-use-as-input',
            title: 'Generate Image',
            type: 'generation_action_card',
          }}
          apiService={createApiServiceMock()}
        />,
      );

      await clickGenerate('image');
      fireEvent.click(
        await screen.findByRole('button', { name: 'Use as input' }),
      );

      expect(screen.queryByText(/^Done$/)).not.toBeInTheDocument();
      const generate = await screen.findByRole('button', {
        name: /generate image/i,
      });
      // The result joins the references, so Generate waits for a fresh quote.
      await waitFor(() => expect(generate).toBeEnabled());
    });
  });
});

describe('GenerationActionCard on the prompt bar', () => {
  const dockedAction = {
    generationParams: {
      model: MODEL_KEYS.REPLICATE_GOOGLE_NANO_BANANA,
      prompt: 'A tangerine microphone on deep navy.',
    },
    generationType: 'image' as const,
    id: 'action-docked',
    title: 'Generate image',
    type: 'generation_action_card' as const,
  };

  function renderDocked({
    activeActionId = 'action-docked',
    isInert = false,
    onUiAction = acceptingUiAction(),
  }: {
    activeActionId?: string | null;
    isInert?: boolean;
    onUiAction?: ReturnType<typeof acceptingUiAction>;
  } = {}) {
    const dockElement = document.createElement('div');
    dockElement.setAttribute('data-testid', 'review-dock-slot');
    document.body.appendChild(dockElement);
    const view = renderGenerationActionCard(
      <AgentGenerationReviewDockContext.Provider
        value={{ activeActionId, dockElement }}
      >
        <div data-testid="conversation">
          <GenerationActionCard
            action={dockedAction}
            apiService={createApiServiceMock({
              models: [
                createModel({
                  key: MODEL_KEYS.REPLICATE_GOOGLE_NANO_BANANA,
                  label: 'Nano Banana',
                }),
              ],
            })}
            isInert={isInert}
            onUiAction={onUiAction}
          />
        </div>
      </AgentGenerationReviewDockContext.Provider>,
    );
    return { ...view, dockElement, onUiAction };
  }

  beforeEach(() => {
    brandState.organizationId = '';
    brandState.selectedBrand = {
      agentConfig: undefined,
      slug: 'test-brand',
    };
    brandState.settings = null;
    brandState.personalSettings = { isAdvancedMode: true };
    brandState.settingsLoading = false;
    storeState.activeThreadId = 'thread-1';
    storeState.uiActionStatesByThread = {};
    useAgentWorkObjectGateStore.setState({ threads: {} });
    useAgentWorkObjectGateStore.getState().setObjects('thread-1', []);
    window.localStorage.clear();
    act(() => {
      useGenerationSetupStore.setState({
        reasonsByScope: {},
        setupByScope: {},
      });
    });
  });

  afterEach(() => {
    document.querySelector('[data-testid="review-dock-slot"]')?.remove();
  });

  it('renders the waiting review in the dock slot and not in the conversation', async () => {
    const { dockElement } = renderDocked();

    expect(
      await screen.findByTestId('generation-review-dock'),
    ).toBeInTheDocument();
    expect(dockElement).toContainElement(
      screen.getByTestId('generation-review-dock'),
    );
    expect(screen.getByTestId('conversation')).toBeEmptyDOMElement();
    expect(screen.getByText('Waiting for you')).toBeInTheDocument();
    // The prompt reads as text: the prompt bar is where a change is asked for.
    expect(screen.getByTestId('generation-review-prompt')).toHaveTextContent(
      'A tangerine microphone on deep navy.',
    );
    expect(screen.queryByRole('textbox')).toBeNull();
  });

  it('sends the docked review to the thread on Generate and hands it to the conversation', async () => {
    const { onUiAction } = renderDocked();

    const generate = await screen.findByRole('button', {
      name: 'Generate image',
    });
    await waitFor(() => expect(generate).toBeEnabled());
    fireEvent.click(generate);

    await waitFor(() =>
      expect(onUiAction).toHaveBeenCalledWith(
        'confirm_generate_media',
        expect.objectContaining({ sourceActionId: 'action-docked' }),
      ),
    );
    // Started: the dock slot empties and the card shows in the conversation.
    await waitFor(() =>
      expect(screen.queryByTestId('generation-review-dock')).toBeNull(),
    );
    expect(screen.getByTestId('conversation')).not.toBeEmptyDOMElement();
  });

  it('declines from the dock', async () => {
    const { onUiAction } = renderDocked();

    fireEvent.click(
      await screen.findByRole('button', { name: 'Decline this generation' }),
    );

    await waitFor(() =>
      expect(onUiAction).toHaveBeenCalledWith('decline_generate_media', {
        sourceActionId: 'action-docked',
      }),
    );
  });

  it('shows Updating and disables Generate while another action holds the thread', async () => {
    renderDocked({ isInert: true });

    expect(await screen.findByText('Updating')).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Generate image' }),
    ).toBeDisabled();
  });

  it('collapses an older review once a newer one waits on the prompt bar', async () => {
    renderDocked({ activeActionId: 'action-newer' });

    expect(
      await screen.findByText('Replaced by an updated review'),
    ).toBeInTheDocument();
    expect(screen.queryByTestId('generation-review-dock')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Generate image' })).toBeNull();
  });

  it('keeps the review in the conversation when no prompt bar hosts it', async () => {
    renderGenerationActionCard(
      <div data-testid="conversation">
        <GenerationActionCard
          action={dockedAction}
          apiService={createApiServiceMock()}
          onUiAction={acceptingUiAction()}
        />
      </div>,
    );

    expect(await screen.findByRole('textbox')).toBeInTheDocument();
    expect(screen.queryByTestId('generation-review-dock')).toBeNull();
  });
});
