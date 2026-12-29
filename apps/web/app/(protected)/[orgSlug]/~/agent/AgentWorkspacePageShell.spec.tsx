import { resolveAuthToken } from '@helpers/auth/auth.helper';
import { TasksService } from '@services/management/tasks.service';
import { act, render, screen } from '@testing-library/react';
import type { ReactElement, ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AgentWorkspacePageShell } from './AgentWorkspacePageShell';

const agentFullPageSpy = vi.fn();
const getTokenMock = vi.fn();
const createFollowUpTasksMock = vi.fn();

const agentChatState = {
  activeThreadId: null as string | null,
  threads: [] as Array<{ brandId?: string | null; id: string }>,
};
let composerShellBrandId: string | undefined;

const collaboration = {
  authors: { authorOf: () => undefined, isShared: false },
  handoff: {},
  viewOnlyNotice: null as string | null,
};
const noAssignedBrand = vi.hoisted(() => ({ value: false }));
vi.mock(
  '@/hooks/navigation/use-has-no-assigned-brand/use-has-no-assigned-brand',
  () => ({ useHasNoAssignedBrand: () => noAssignedBrand.value }),
);

vi.mock('@/components/workspace-shell/use-agent-thread-collaboration', () => ({
  useAgentThreadCollaboration: () => collaboration,
}));

vi.mock('@genfeedai/agent', () => ({
  AgentHandoffProvider: ({ children }: { children: ReactNode }) => children,
  AgentMessageAuthorProvider: ({ children }: { children: ReactNode }) =>
    children,
  AgentFullPage: (props: Record<string, unknown>) => {
    agentFullPageSpy(props);
    return null;
  },
  useAgentChatStore: (selector: (state: typeof agentChatState) => unknown) =>
    selector(agentChatState),
  useConversationComposerShell: () =>
    composerShellBrandId ? { brandId: composerShellBrandId } : null,
}));

vi.mock(
  '@/features/library/knowledge/components/KnowledgeReferenceSection',
  () => ({
    default: () => null,
  }),
);

const pushMock = vi.fn();
const replaceMock = vi.fn();

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => '/',
  useRouter: () => ({
    push: pushMock,
    replace: replaceMock,
  }),
}));

vi.mock('next-intl', () => ({
  useTranslations: () => (key: string) => key,
}));

vi.mock('@hooks/navigation/use-org-url', () => ({
  useOrgUrl: () => ({
    orgHref: (path: string) => `/test-org/~${path}`,
  }),
}));

vi.mock('@genfeedai/auth-client/react', () => ({
  useAuth: () => ({
    getToken: getTokenMock,
  }),
}));

vi.mock('@helpers/auth/auth.helper', () => ({
  resolveAuthToken: vi.fn(),
}));

vi.mock('@genfeedai/config/license', () => ({
  hasOrganizationBillingHint: vi.fn(() => false),
}));

vi.mock('@services/management/tasks.service', async () => {
  const actual = await vi.importActual<
    typeof import('@services/management/tasks.service')
  >('@services/management/tasks.service');

  return {
    ...actual,
    TasksService: {
      getInstance: vi.fn(),
    },
  };
});

const handleOAuthConnectMock = vi.fn();

vi.mock('./agent-workspace-context', () => ({
  useAgentWorkspace: () => ({
    agentApiService: { kind: 'service' },
    handleOAuthConnect: handleOAuthConnectMock,
    isLoaded: true,
  }),
}));

describe('AgentWorkspacePageShell', () => {
  beforeEach(() => {
    agentFullPageSpy.mockClear();
    agentChatState.activeThreadId = null;
    agentChatState.threads = [];
    composerShellBrandId = undefined;
    noAssignedBrand.value = false;
    collaboration.viewOnlyNotice = null;
    pushMock.mockClear();
    replaceMock.mockClear();
    getTokenMock.mockResolvedValue('authProvider-token');
    vi.mocked(resolveAuthToken).mockResolvedValue('api-token');
    createFollowUpTasksMock.mockResolvedValue([
      { id: 'task-1' },
      { id: 'task-2' },
    ]);
    vi.mocked(TasksService.getInstance).mockReturnValue({
      createChildTasks: createFollowUpTasksMock,
    } as unknown as ReturnType<typeof TasksService.getInstance>);
  });

  it('says whom to ask in place of the start screen without a brand', () => {
    noAssignedBrand.value = true;
    render(<AgentWorkspacePageShell showStartScreen />);
    const { renderStartScreen } = agentFullPageSpy.mock.calls[0][0] as {
      renderStartScreen: (actions: { send: () => void }) => ReactElement;
    };

    render(renderStartScreen({ send: vi.fn() }));

    expect(screen.getByText('title')).toBeInTheDocument();
    expect(screen.getByText('description')).toBeInTheDocument();
  });

  it('renders the shared shell container', () => {
    const { container } = render(<AgentWorkspacePageShell />);

    expect(container.firstChild).toHaveClass(
      'flex',
      'h-full',
      'min-h-0',
      'w-full',
      'flex-1',
      'flex-col',
      'overflow-hidden',
    );
  });

  it('passes workspace wiring through to AgentFullPage', () => {
    render(<AgentWorkspacePageShell threadId="thread-123" />);

    expect(agentFullPageSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        apiService: { kind: 'service' },
        authReady: true,
        newChatHref: '/test-org/~/agent/new',
        onOAuthConnect: handleOAuthConnectMock,
        showThreadSidebar: false,
        threadId: 'thread-123',
      }),
    );
  });

  it('hands AgentFullPage the start screen only when asked to', () => {
    const { rerender } = render(
      <AgentWorkspacePageShell threadId="thread-1" />,
    );
    const plain = agentFullPageSpy.mock.calls.at(-1)?.[0] as Record<
      string,
      unknown
    >;
    expect(plain.renderStartScreen).toBeUndefined();
    expect(plain.emptyStateTitle).toBeUndefined();

    rerender(<AgentWorkspacePageShell showStartScreen threadId="thread-1" />);
    const withStart = agentFullPageSpy.mock.calls.at(-1)?.[0] as {
      emptyStateTitle: string;
      renderStartScreen: unknown;
    };
    expect(withStart.emptyStateTitle).toBe('title');
    expect(withStart.renderStartScreen).toEqual(expect.any(Function));
  });

  it('tells the conversation why a viewer cannot write', () => {
    collaboration.viewOnlyNotice = 'Ana shared this with you to view.';
    render(<AgentWorkspacePageShell threadId="thread-1" />);

    expect(agentFullPageSpy).toHaveBeenLastCalledWith(
      expect.objectContaining({
        viewOnlyNotice: 'Ana shared this with you to view.',
      }),
    );
  });

  it('routes billing actions to Credits in OSS mode', () => {
    render(<AgentWorkspacePageShell />);

    const props = agentFullPageSpy.mock.calls[0]?.[0] as {
      onNavigateToBilling: () => void;
    };
    props.onNavigateToBilling();

    expect(pushMock).toHaveBeenCalledWith(
      expect.stringContaining('settings=organization%2Fcredits'),
    );
  });

  it('creates workspace follow-up tasks through the shared workspace service', async () => {
    render(<AgentWorkspacePageShell />);

    const props = agentFullPageSpy.mock.calls[0]?.[0] as {
      onCreateFollowUpTasks: (
        taskId: string,
      ) => Promise<{ createdCount: number }>;
    };

    await expect(
      props.onCreateFollowUpTasks('workspace-task-1'),
    ).resolves.toEqual({
      createdCount: 2,
    });

    expect(createFollowUpTasksMock).toHaveBeenCalledWith('workspace-task-1');
  });

  it('mounts the Knowledge section for the brand the next turn runs under', () => {
    composerShellBrandId = 'brand-composer';
    agentChatState.activeThreadId = 'thread-1';
    agentChatState.threads = [{ brandId: 'brand-thread', id: 'thread-1' }];
    render(<AgentWorkspacePageShell threadId="thread-1" />);

    const props = agentFullPageSpy.mock.lastCall?.[0] as {
      knowledgeSection: ReactElement<{ brandId?: string }>;
      knowledgeSelection: unknown;
    };
    expect(props.knowledgeSection.props.brandId).toBe('brand-composer');
    expect(props.knowledgeSelection).toEqual({});
  });

  it("falls back to the open thread's brand for the Knowledge section", () => {
    agentChatState.activeThreadId = 'thread-1';
    agentChatState.threads = [{ brandId: 'brand-thread', id: 'thread-1' }];
    render(<AgentWorkspacePageShell threadId="thread-1" />);

    const props = agentFullPageSpy.mock.lastCall?.[0] as {
      knowledgeSection: ReactElement<{ brandId?: string }>;
    };
    expect(props.knowledgeSection.props.brandId).toBe('brand-thread');
  });

  it('sends the picked Knowledge and drops it when the brand changes', () => {
    composerShellBrandId = 'brand-a';
    const { rerender } = render(<AgentWorkspacePageShell />);

    const initialProps = agentFullPageSpy.mock.lastCall?.[0] as {
      knowledgeSection: ReactElement<{
        onChange: (value: { sourceIds: string[] }) => void;
      }>;
    };
    const picker = initialProps.knowledgeSection;
    act(() => picker.props.onChange({ sourceIds: ['source-a'] }));

    expect(agentFullPageSpy.mock.lastCall?.[0]).toEqual(
      expect.objectContaining({
        knowledgeSelection: { sourceIds: ['source-a'] },
      }),
    );

    composerShellBrandId = 'brand-b';
    rerender(<AgentWorkspacePageShell />);

    const props = agentFullPageSpy.mock.lastCall?.[0] as {
      knowledgeSection: ReactElement<{ brandId?: string }>;
      knowledgeSelection: unknown;
    };
    expect(props.knowledgeSection.props.brandId).toBe('brand-b');
    expect(props.knowledgeSelection).toEqual({});
  });
});
