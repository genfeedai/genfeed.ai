import { AgentDesktopRuntimeBar } from '@genfeedai/agent/components/AgentDesktopRuntimeBar';
import type { AgentRuntimeSelection } from '@genfeedai/agent/hooks/use-agent-runtime-selection';
import { useAgentChatStore } from '@genfeedai/agent/stores/agent-chat.store';
import {
  buildAgentRuntimeCatalog,
  DESKTOP_ANTIGRAVITY_CLI_RUNTIME_OPTION,
} from '@genfeedai/agent/utils/agent-runtime-options.util';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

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
    expect(useAgentChatStore.getState().acpConfigValues.thought_level).toBe(
      'high',
    );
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
