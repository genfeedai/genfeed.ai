import { AgentDesktopRuntimeBar } from '@genfeedai/agent/components/AgentDesktopRuntimeBar';
import {
  type AgentRuntimeSelection,
  useAgentRuntimeSelection,
} from '@genfeedai/agent/hooks/use-agent-runtime-selection';
import { useDesktopCliAgentChat } from '@genfeedai/agent/hooks/use-desktop-cli-agent-chat';
import { resetDesktopLocalToolsCache } from '@genfeedai/agent/hooks/use-desktop-local-tools';
import type { AgentRuntimeOption } from '@genfeedai/agent/models/agent-runtime.model';
import type { AgentApiService } from '@genfeedai/agent/services/agent-api.service';
import { useAgentChatStore } from '@genfeedai/agent/stores/agent-chat.store';
import {
  buildAgentRuntimeCatalog,
  DESKTOP_ANTIGRAVITY_CLI_RUNTIME_OPTION,
  DESKTOP_OPENCODE_CLI_RUNTIME_OPTION,
} from '@genfeedai/agent/utils/agent-runtime-options.util';
import { AgentThreadStatus } from '@genfeedai/contracts';
import type { AgentExternalRuntimeKey } from '@genfeedai/contracts/constants';
import type { IDesktopCliAgentTurnRequest } from '@genfeedai/contracts/desktop';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const modelChoice = vi.hoisted(() => ({ isChoosing: false }));
vi.mock(
  '@genfeedai/contexts/user/use-is-choosing-models/use-is-choosing-models',
  () => ({ useIsChoosingModels: () => modelChoice.isChoosing }),
);

const UPGRADE_MESSAGE =
  'This Codex CLI is too old to run Genfeed agent turns. Update it with `npm install -g @openai/codex@latest`, then restart Genfeed Desktop.';

function buildSelection(
  upgradesRequired: { key: string; message: string }[],
): AgentRuntimeSelection {
  const catalog = buildAgentRuntimeCatalog({
    desktopTools: {
      anyDetected: false,
      claude: false,
      codex: false,
      detected: [],
      grok: false,
      upgradesRequired,
    },
  });

  return {
    capabilities: null,
    catalog,
    updateFailure: null,
    hasDesktopCliRuntimes: false,
    onRuntimeChange: vi.fn(),
    runtimeNotice: catalog.localToolNotice,
    selectedRuntime: catalog.options[0] ?? {
      category: 'auto',
      description: '',
      key: '',
      label: 'Auto',
      provider: 'genfeed',
      requestedModel: '',
    },
    switchToHosted: vi.fn(),
    webBlockedRuntime: null,
  };
}

describe('AgentDesktopRuntimeBar', () => {
  beforeEach(() => {
    modelChoice.isChoosing = true;
  });

  it('keeps the CLI model choice out of the bar until the person asks for it', () => {
    modelChoice.isChoosing = false;
    useAgentChatStore.setState(useAgentChatStore.getInitialState(), true);
    render(
      <AgentDesktopRuntimeBar
        selection={{
          ...buildSelection([]),
          capabilities: {
            configOptions: [
              {
                currentValue: 'medium',
                id: 'thought_level',
                label: 'Thinking',
                options: [{ label: 'Medium', value: 'medium' }],
              },
            ],
            models: [{ id: 'gemini-3-pro', label: 'Gemini 3 Pro' }],
            runtimeKey: 'local/antigravity-cli',
            transport: 'acp',
          },
          selectedRuntime: DESKTOP_ANTIGRAVITY_CLI_RUNTIME_OPTION,
        }}
      />,
    );

    expect(
      screen.getByTestId('acp-config-select-thought_level'),
    ).toBeInTheDocument();
    expect(
      screen.queryByTestId('acp-live-model-select'),
    ).not.toBeInTheDocument();
  });

  it('tells the user how to update a Codex CLI that is too old', () => {
    render(
      <AgentDesktopRuntimeBar
        selection={buildSelection([{ key: 'codex', message: UPGRADE_MESSAGE }])}
      />,
    );

    expect(
      screen.getByTestId('agent-desktop-runtime-notice'),
    ).toHaveTextContent('npm install -g @openai/codex@latest');
  });

  it('shows no notice when every installed CLI is ready', () => {
    render(<AgentDesktopRuntimeBar selection={buildSelection([])} />);

    expect(screen.queryByTestId('agent-desktop-runtime-notice')).toBeNull();
    expect(screen.getByTestId('agent-desktop-runtime-bar').textContent).toBe(
      'Default',
    );
    expect(screen.queryByText(/Runs on Genfeed/)).toBeNull();
    expect(screen.queryByText(/uses Genfeed credits/)).toBeNull();
  });

  it('renders live ACP model and thinking-level selectors plus a $0 credits badge for local runtimes', async () => {
    const user = userEvent.setup();
    useAgentChatStore.setState(useAgentChatStore.getInitialState(), true);
    const onRuntimeChange = vi.fn();
    const selection: AgentRuntimeSelection = {
      ...buildSelection([]),
      capabilities: {
        configOptions: [
          {
            currentValue: 'medium',
            id: 'thought_level',
            label: 'Thinking',
            options: [
              { label: 'Medium', value: 'medium' },
              { label: 'High', value: 'high' },
            ],
          },
        ],
        defaultModelId: 'gemini-3-pro',
        models: [
          { id: 'gemini-3-pro', label: 'Gemini 3 Pro' },
          { id: 'gemini-3-flash', label: 'Gemini 3 Flash' },
        ],
        runtimeKey: 'local/antigravity-cli',
        transport: 'acp',
      },
      hasDesktopCliRuntimes: true,
      onRuntimeChange,
      selectedRuntime: DESKTOP_ANTIGRAVITY_CLI_RUNTIME_OPTION,
    };

    render(<AgentDesktopRuntimeBar selection={selection} />);

    expect(screen.getByTestId('acp-zero-credits-badge')).toHaveTextContent(
      '$0 credits',
    );

    await user.click(screen.getByTestId('acp-live-model-select'));
    await user.click(screen.getByRole('option', { name: 'Gemini 3 Flash' }));
    expect(onRuntimeChange).toHaveBeenCalledWith({
      ...DESKTOP_ANTIGRAVITY_CLI_RUNTIME_OPTION,
      requestedModel: 'gemini-3-flash',
    });

    await user.click(screen.getByTestId('acp-config-select-thought_level'));
    await user.click(screen.getByRole('option', { name: 'Thinking: High' }));
    expect(
      screen.getByTestId('acp-config-select-thought_level'),
    ).toHaveTextContent('Thinking: High');
  });

  it('keeps the options chosen for one CLI off the next one, and restores them on return', async () => {
    const user = userEvent.setup();
    useAgentChatStore.setState(useAgentChatStore.getInitialState(), true);
    const buildRuntimeSelection = (
      runtime: AgentRuntimeOption,
      runtimeKey: AgentExternalRuntimeKey,
      currentValue: string,
      choices: { label: string; value: string }[],
    ): AgentRuntimeSelection => ({
      ...buildSelection([]),
      capabilities: {
        configOptions: [
          {
            currentValue,
            id: 'thought_level',
            label: 'Thinking',
            options: choices,
          },
        ],
        models: [],
        runtimeKey,
        transport: 'acp',
      },
      selectedRuntime: runtime,
    });
    const antigravity = buildRuntimeSelection(
      DESKTOP_ANTIGRAVITY_CLI_RUNTIME_OPTION,
      'local/antigravity-cli',
      'medium',
      [
        { label: 'Medium', value: 'medium' },
        { label: 'High', value: 'high' },
      ],
    );
    const openCode = buildRuntimeSelection(
      DESKTOP_OPENCODE_CLI_RUNTIME_OPTION,
      'local/opencode-cli',
      'brief',
      [
        { label: 'Brief', value: 'brief' },
        { label: 'Deep', value: 'deep' },
      ],
    );
    const { rerender } = render(
      <AgentDesktopRuntimeBar selection={antigravity} />,
    );
    const select = () => screen.getByTestId('acp-config-select-thought_level');

    await user.click(select());
    await user.click(screen.getByRole('option', { name: 'Thinking: High' }));
    await waitFor(() => expect(select()).toHaveTextContent('Thinking: High'));

    rerender(<AgentDesktopRuntimeBar selection={openCode} />);
    await waitFor(() => expect(select()).toHaveTextContent('Thinking: Brief'));

    await user.click(select());
    await user.click(screen.getByRole('option', { name: 'Thinking: Deep' }));
    await waitFor(() => expect(select()).toHaveTextContent('Thinking: Deep'));

    rerender(<AgentDesktopRuntimeBar selection={antigravity} />);
    await waitFor(() => expect(select()).toHaveTextContent('Thinking: High'));
  });

  it('starts on the CLI default when the CLI names none, and can go back to it', async () => {
    const user = userEvent.setup();
    useAgentChatStore.setState(useAgentChatStore.getInitialState(), true);
    const onRuntimeChange = vi.fn();
    const selection: AgentRuntimeSelection = {
      ...buildSelection([]),
      capabilities: {
        configOptions: [],
        models: [{ id: 'gpt-6.3-astra', label: 'GPT-6.3-Astra' }],
        runtimeKey: 'local/codex-cli',
        transport: 'cli-stream',
      },
      onRuntimeChange,
      selectedRuntime: {
        ...DESKTOP_ANTIGRAVITY_CLI_RUNTIME_OPTION,
        key: 'local/codex-cli',
        requestedModel: '',
      },
    };
    const { rerender } = render(
      <AgentDesktopRuntimeBar selection={selection} />,
    );
    const defaultLabel =
      screen.getByTestId('acp-live-model-select').textContent ?? '';
    expect(defaultLabel).toMatch(/default/i);

    rerender(
      <AgentDesktopRuntimeBar
        selection={{
          ...selection,
          selectedRuntime: {
            ...selection.selectedRuntime,
            requestedModel: 'gpt-6.3-astra',
          },
        }}
      />,
    );
    await waitFor(() =>
      expect(screen.getByTestId('acp-live-model-select')).toHaveTextContent(
        'GPT-6.3-Astra',
      ),
    );

    await user.click(screen.getByTestId('acp-live-model-select'));
    await user.click(screen.getByRole('option', { name: defaultLabel }));
    expect(onRuntimeChange).toHaveBeenCalledWith(
      expect.objectContaining({ requestedModel: '' }),
    );
  });

  it('gates workspace folder controls from declared provider capabilities rather than runtime keys', () => {
    const selection: AgentRuntimeSelection = {
      ...buildSelection([]),
      capabilities: {
        configOptions: [],
        features: {
          supportsApprovalPassthrough: true,
          supportsFork: true,
          supportsModelSwitch: true,
          supportsPersistentSession: true,
          supportsWorkspaceFolder: true,
        },
        models: [],
        runtimeKey: 'local/antigravity-cli',
        transport: 'acp',
      },
      hasDesktopCliRuntimes: true,
      selectedRuntime: DESKTOP_ANTIGRAVITY_CLI_RUNTIME_OPTION,
    };

    render(<AgentDesktopRuntimeBar selection={selection} />);
    expect(screen.getByTestId('agent-desktop-runtime-bar')).toBeInTheDocument();
  });
});

const THREAD = {
  contextVersion: 1,
  createdAt: '2026-12-19T00:00:00.000Z',
  id: 'thread-1',
  runtimeKey: 'local/claude-cli',
  status: AgentThreadStatus.ACTIVE,
  updatedAt: '2026-12-19T00:00:00.000Z',
};
const apiService = {
  updateThread: async (
    _threadId: string,
    patch: { requestedModel?: string; runtimeKey?: string },
  ) => ({ ...THREAD, ...patch }),
} as unknown as AgentApiService;

function Composer() {
  const selection = useAgentRuntimeSelection({ apiService, isActive: false });
  const { blockedReason, sendMessage } = useDesktopCliAgentChat({ apiService });
  return (
    <>
      <AgentDesktopRuntimeBar selection={selection} />
      <button
        disabled={blockedReason !== null}
        onClick={() => void sendMessage('Hi')}
        type="button"
      >
        Send
      </button>
    </>
  );
}

describe('AgentDesktopRuntimeBar turn options', () => {
  let requests: IDesktopCliAgentTurnRequest[] = [];

  function buildCapabilities(
    runtimeKey: string,
    currentValue: string,
    choices: string[],
  ) {
    return {
      configOptions: [
        {
          currentValue,
          id: 'thought_level',
          label: 'Thinking',
          options: choices.map((value) => ({ label: value, value })),
        },
      ],
      models: [],
      runtimeKey,
      transport: 'cli-stream',
    };
  }

  beforeEach(() => {
    requests = [];
    window.localStorage.clear();
    resetDesktopLocalToolsCache();
    useAgentChatStore.setState(useAgentChatStore.getInitialState(), true);
    vi.stubGlobal('genfeedDesktop', {
      agentRuntime: {
        cancelTurn: async () => undefined,
        listCapabilities: async () => [
          buildCapabilities('local/claude-cli', 'medium', ['medium', 'high']),
          buildCapabilities('local/codex-cli', 'brief', ['brief', 'deep']),
        ],
        onEvent: () => () => undefined,
        startTurn: (request: IDesktopCliAgentTurnRequest) => {
          requests.push(request);
          return new Promise(() => undefined);
        },
      },
      app: {
        detectLocalTools: async () => ({
          anyDetected: true,
          claude: true,
          codex: true,
          detected: ['claude', 'codex'],
          grok: false,
          upgradesRequired: [],
        }),
      },
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    resetDesktopLocalToolsCache();
  });

  it.each([
    ['a draft', { activeThreadId: null, draftRuntimeKey: 'local/claude-cli' }],
    ['an open thread', { activeThreadId: THREAD.id, threads: [THREAD] }],
  ])(
    'sends only the options of the CLI that runs the turn in %s',
    async (_name, state) => {
      const user = userEvent.setup();
      useAgentChatStore.setState(state);
      render(<Composer />);
      const pick = async (label: string) => {
        await user.click(
          await screen.findByTestId('acp-config-select-thought_level'),
        );
        await user.click(
          await screen.findByRole('option', { name: `Thinking: ${label}` }),
        );
      };
      const switchTo = async (from: RegExp, to: RegExp) => {
        await user.click(screen.getByRole('button', { name: from }));
        await user.click(
          await screen.findByRole('menuitemradio', { name: to }),
        );
        await screen.findByRole('button', {
          name: new RegExp(`Run with .*${to.source}`, 'i'),
        });
      };

      await pick('high');
      await switchTo(/Run with .*claude/i, /codex/i);
      await waitFor(() =>
        expect(
          screen.getByTestId('acp-config-select-thought_level'),
        ).toHaveTextContent('Thinking: brief'),
      );
      await user.click(screen.getByRole('button', { name: 'Send' }));
      await waitFor(() => expect(requests).toHaveLength(1));
      expect(requests[0]).toMatchObject({ runtimeKey: 'local/codex-cli' });
      expect(requests[0]).not.toHaveProperty('configValues');
    },
  );

  it('sends the options chosen earlier when the user returns to that CLI', async () => {
    const user = userEvent.setup();
    useAgentChatStore.setState({ draftRuntimeKey: 'local/claude-cli' });
    render(<Composer />);
    await user.click(
      await screen.findByTestId('acp-config-select-thought_level'),
    );
    await user.click(
      await screen.findByRole('option', { name: 'Thinking: high' }),
    );
    await user.click(
      screen.getByRole('button', { name: /Run with .*claude/i }),
    );
    await user.click(
      await screen.findByRole('menuitemradio', { name: /codex/i }),
    );
    await user.click(
      await screen.findByTestId('acp-config-select-thought_level'),
    );
    await user.click(
      await screen.findByRole('option', { name: 'Thinking: deep' }),
    );
    await user.click(screen.getByRole('button', { name: /Run with .*codex/i }));
    await user.click(
      await screen.findByRole('menuitemradio', { name: /claude/i }),
    );
    await user.click(screen.getByRole('button', { name: 'Send' }));

    await waitFor(() => expect(requests).toHaveLength(1));
    expect(requests[0]).toMatchObject({
      configValues: { thought_level: 'high' },
      runtimeKey: 'local/claude-cli',
    });
  });
});
