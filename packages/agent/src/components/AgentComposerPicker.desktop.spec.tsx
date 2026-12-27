import { AgentComposerPicker } from '@genfeedai/agent/components/AgentComposerPicker';
import { useAgentRuntimeSelection } from '@genfeedai/agent/hooks/use-agent-runtime-selection';
import { useDesktopCliAgentChat } from '@genfeedai/agent/hooks/use-desktop-cli-agent-chat';
import { resetDesktopLocalToolsCache } from '@genfeedai/agent/hooks/use-desktop-local-tools';
import type { AgentApiService } from '@genfeedai/agent/services/agent-api.service';
import { useAgentChatStore } from '@genfeedai/agent/stores/agent-chat.store';
import { AgentThreadStatus } from '@genfeedai/contracts';
import type {
  IDesktopCliAgentRuntimeCapabilities,
  IDesktopCliAgentTurnRequest,
} from '@genfeedai/contracts/desktop';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';

vi.mock('@genfeedai/agent/hooks/use-agent-choice-models', () => ({
  useAgentChoiceModels: () => ({
    getModels: () => ({ hasError: false, isLoading: false, models: [] }),
    load: () => undefined,
  }),
}));
vi.mock('@genfeedai/agent/components/AgentResultChoices', () => ({
  default: () => <p>Result choices</p>,
}));
vi.mock('next-intl', async () => {
  const { createTranslateFromCatalog } = await import(
    '@ui/tests/next-intl.stub'
  );
  const { default: agent } = await import(
    '../../../../apps/web/messages/en/agent.json'
  );
  const { default: ui } = await import(
    '../../../../apps/web/messages/en/ui.json'
  );
  return { useTranslations: createTranslateFromCatalog({ agent, ui }) };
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

const CAPABILITIES: IDesktopCliAgentRuntimeCapabilities[] = [
  {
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
      {
        currentValue: 'default',
        id: 'mode',
        label: 'Mode',
        options: [
          { label: 'Default', value: 'default' },
          { label: 'Plan', value: 'plan' },
        ],
      },
    ],
    defaultModelId: 'opus',
    models: [
      { id: 'opus', label: 'Claude Opus' },
      { id: 'sonnet', label: 'Claude Sonnet' },
    ],
    runtimeKey: 'local/claude-cli',
    transport: 'cli-stream',
  },
  {
    configOptions: [
      {
        currentValue: 'brief',
        id: 'thought_level',
        label: 'Thinking',
        options: [
          { label: 'Brief', value: 'brief' },
          { label: 'Deep', value: 'deep' },
        ],
      },
    ],
    models: [{ id: 'gpt', label: 'GPT Astra' }],
    runtimeKey: 'local/codex-cli',
    transport: 'cli-stream',
  },
];

function Composer({ isChoosingModels }: { isChoosingModels: boolean }) {
  const selection = useAgentRuntimeSelection({ apiService, isActive: false });
  const { blockedReason, sendMessage } = useDesktopCliAgentChat({ apiService });
  return (
    <>
      <AgentComposerPicker
        apiService={apiService}
        creditsAvailable={100}
        isChoosingModels={isChoosingModels}
        modelChoices={{}}
        onModelChoiceChange={() => undefined}
        runtimeSelection={selection}
      />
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

describe('AgentComposerPicker in Desktop', () => {
  let requests: IDesktopCliAgentTurnRequest[] = [];

  beforeAll(() => {
    Element.prototype.scrollIntoView = vi.fn();
    Element.prototype.hasPointerCapture = vi.fn(() => false);
  });

  beforeEach(() => {
    requests = [];
    window.localStorage.clear();
    resetDesktopLocalToolsCache();
    useAgentChatStore.setState(useAgentChatStore.getInitialState(), true);
    vi.stubGlobal('genfeedDesktop', {
      agentRuntime: {
        cancelTurn: async () => undefined,
        listCapabilities: async () => CAPABILITIES,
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

  const chip = () => screen.getByTestId('agent-composer-picker');
  const logo = () =>
    chip()
      .querySelector('[data-runtime-logo]')
      ?.getAttribute('data-runtime-logo');

  async function openPicker(isChoosingModels = false) {
    const user = userEvent.setup();
    render(<Composer isChoosingModels={isChoosingModels} />);
    await waitFor(() => expect(chip()).toHaveTextContent('Medium'));
    await user.click(chip());
    const picker = within(await screen.findByRole('dialog'));
    const runtimes = within(
      picker.getByRole('navigation', { name: 'Runs with' }),
    );
    return { picker, runtimes, user };
  }

  it.each([
    ['a draft', { activeThreadId: null, draftRuntimeKey: 'local/claude-cli' }],
    ['an open thread', { activeThreadId: THREAD.id, threads: [THREAD] }],
  ])(
    'shows the CLI, its model and its thinking level on one button in %s',
    async (_name, state) => {
      useAgentChatStore.setState(state);
      const { picker, user } = await openPicker();
      expect(logo()).toBe('claude');
      expect(chip()).toHaveTextContent('Claude Opus');

      await user.click(picker.getByRole('option', { name: /Claude Sonnet/ }));
      await waitFor(() => expect(chip()).toHaveTextContent('Claude Sonnet'));
      await user.click(picker.getByRole('radio', { name: 'High' }));
      await waitFor(() => expect(chip()).toHaveTextContent('High'));

      await user.click(picker.getByRole('option', { name: /Default model/ }));
      await waitFor(() => expect(chip()).toHaveTextContent('Claude Opus'));
    },
  );

  it('sends the model, thinking level and permission of the CLI that runs the turn', async () => {
    useAgentChatStore.setState({ draftRuntimeKey: 'local/claude-cli' });
    const { picker, user } = await openPicker();

    await user.click(picker.getByRole('option', { name: /Claude Sonnet/ }));
    await user.click(picker.getByRole('radio', { name: 'High' }));
    await user.click(picker.getByRole('radio', { name: 'Plan' }));
    await user.keyboard('{Escape}');
    await user.click(screen.getByRole('button', { name: 'Send' }));

    await waitFor(() => expect(requests).toHaveLength(1));
    expect(requests[0]).toMatchObject({
      configValues: { mode: 'plan', thought_level: 'high' },
      model: 'sonnet',
      runtimeKey: 'local/claude-cli',
    });
    expect(requests[0]).not.toHaveProperty('specialistRole');
  });

  it('keeps the options chosen for one CLI off the next, and restores them on return', async () => {
    useAgentChatStore.setState({ draftRuntimeKey: 'local/claude-cli' });
    const { picker, runtimes, user } = await openPicker();

    await user.click(picker.getByRole('radio', { name: 'High' }));
    await user.click(runtimes.getByRole('button', { name: 'Codex' }));
    await waitFor(() => expect(chip()).toHaveTextContent('Brief'));
    expect(logo()).toBe('codex');
    expect(chip()).not.toHaveTextContent('High');

    await user.click(runtimes.getByRole('button', { name: 'Claude Code' }));
    await waitFor(() => expect(chip()).toHaveTextContent('High'));
    await user.click(runtimes.getByRole('button', { name: 'Codex' }));
    await user.keyboard('{Escape}');
    await user.click(screen.getByRole('button', { name: 'Send' }));

    await waitFor(() => expect(requests).toHaveLength(1));
    expect(requests[0]).toMatchObject({ runtimeKey: 'local/codex-cli' });
    expect(requests[0]).not.toHaveProperty('configValues');
  });

  it('offers Genfeed once, and says it uses credits', async () => {
    useAgentChatStore.setState({ draftRuntimeKey: 'local/claude-cli' });
    const { picker, runtimes, user } = await openPicker();

    expect(
      runtimes
        .getAllByRole('button')
        .map((button) => button.getAttribute('aria-label')),
    ).toEqual(['Genfeed', 'Claude Code', 'Codex']);
    expect(
      picker.getByText('Your Claude Code plan, no credits'),
    ).toBeInTheDocument();

    await user.click(runtimes.getByRole('button', { name: 'Genfeed' }));
    await waitFor(() => expect(logo()).toBe('genfeed'));
    expect(picker.getByText(/uses Genfeed credits/)).toBeInTheDocument();
    expect(picker.queryByText('Result choices')).toBeNull();
  });

  it('keeps the results a CLI makes one tab away for a person who picks models', async () => {
    useAgentChatStore.setState({ draftRuntimeKey: 'local/claude-cli' });
    const { picker, user } = await openPicker(true);

    expect(picker.queryByText('Result choices')).toBeNull();
    await user.click(picker.getByRole('radio', { name: 'Results' }));
    expect(await picker.findByText('Result choices')).toBeInTheDocument();
  });
});
