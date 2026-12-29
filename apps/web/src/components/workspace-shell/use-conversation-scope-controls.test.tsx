import type { AgentRunRecord } from '@genfeedai/agent/stores/agent-chat.store.run';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';

const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn() }));
const routedOrganization = vi.hoisted(() => ({
  organizations: [
    { id: 'org-1', isActive: true, label: 'Acme', slug: 'acme' },
    { id: 'org-2', isActive: false, label: 'Other', slug: 'other' },
  ],
  status: 'matched',
  switchOrganization: vi.fn(),
}));
const store = vi.hoisted(() => ({
  activeThreadId: null as string | null,
  resetActiveConversationState: vi.fn(),
  runsByThread: {} as Record<string, AgentRunRecord>,
  setActiveThread: vi.fn(),
  upsertThread: vi.fn(),
}));
const api = vi.hoisted(() => ({
  createThread: vi.fn(),
  getThread: vi.fn(),
  updateThreadContext: vi.fn(),
}));

const brands = [
  {
    id: 'brand-a',
    label: 'Brand A',
    organization: { id: 'org-1', slug: 'acme' },
    slug: 'brand-a',
  },
  {
    id: 'brand-b',
    label: 'Brand B',
    organization: { id: 'org-1', slug: 'acme' },
    slug: 'brand-b',
  },
];

vi.mock('@genfeedai/agent', () => ({
  useAgentChatStore: (selector: (state: typeof store) => unknown) =>
    selector(store),
}));

vi.mock('@genfeedai/contexts/user/brand-context/brand-context', () => ({
  useBrand: () => ({
    brandId: 'brand-a',
    brands,
    organizationId: 'org-1',
  }),
}));

vi.mock(
  '@genfeedai/contexts/user/organization-context/organization-context',
  () => ({
    useRoutedOrganization: () => routedOrganization,
  }),
);

vi.mock('next/navigation', () => ({
  usePathname: () => '/',
  useRouter: () => router,
}));

vi.mock('@/lib/workspace-shell/workspace-shell-registry', () => ({
  resolveWorkspaceShellRoute: () => ({ mode: 'canvas' }),
}));

vi.mock('@ui/menus/switcher-dropdown/SwitcherDropdown', () => ({
  default: ({
    items,
    onSelect,
    renderTrigger,
  }: {
    items: { id: string; label: string }[];
    onSelect: (id: string) => void;
    renderTrigger: (state: { isOpen: boolean }) => ReactNode;
  }) => (
    <div>
      {renderTrigger({ isOpen: false })}
      {items.map((item) => (
        <button key={item.id} onClick={() => onSelect(item.id)} type="button">
          Select {item.label}
        </button>
      ))}
    </div>
  ),
}));

vi.mock('@ui/primitives/button', () => ({
  Button: ({
    ariaLabel,
    children,
    isDisabled,
    onClick,
  }: {
    ariaLabel?: string;
    children?: ReactNode;
    isDisabled?: boolean;
    onClick?: () => void;
  }) => (
    <button
      aria-label={ariaLabel}
      disabled={isDisabled}
      onClick={onClick}
      type="button"
    >
      {children}
    </button>
  ),
}));

vi.mock('@ui/primitives/dialog', () => ({
  Dialog: ({ children, open }: { children: ReactNode; open: boolean }) =>
    open ? <div>{children}</div> : null,
  DialogBody: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  DialogContent: ({ children }: { children: ReactNode }) => (
    <div>{children}</div>
  ),
  DialogDescription: ({ children }: { children: ReactNode }) => (
    <p>{children}</p>
  ),
  DialogFooter: ({ children }: { children: ReactNode }) => (
    <div>{children}</div>
  ),
  DialogHeader: ({ children }: { children: ReactNode }) => (
    <div>{children}</div>
  ),
  DialogTitle: ({ children }: { children: ReactNode }) => <h2>{children}</h2>,
}));

import { useAgentChatStore } from '@genfeedai/agent/stores/agent-chat.store';
import { useConversationScopeControls } from './use-conversation-scope-controls';

const activeThread = {
  brandId: 'brand-a' as string | null,
  contextVersion: 3,
  createdAt: '2026-07-13T00:00:00.000Z',
  id: 'thread-1',
  organizationId: 'org-1',
  status: 'active',
  updatedAt: '2026-07-13T00:00:00.000Z',
};

function Harness({
  activeThreadOverride = activeThread,
  routeBrandId = null,
}: {
  readonly activeThreadOverride?: typeof activeThread | null;
  readonly routeBrandId?: string | null;
} = {}) {
  const state = useConversationScopeControls({
    activeThread: activeThreadOverride as never,
    apiService: api as never,
    currentDraftScopeKey: 'acme:thread-1:3',
    pathname: '/acme/brand-a/library/assets',
    routeBrandId,
    searchParams: new URLSearchParams('thread=thread-1'),
  });

  return (
    <div>
      <span>{state.contextLabel}</span>
      <span>{state.isConsequentiallyBlocked ? 'blocked' : 'ready'}</span>
      {state.scopeControls}
    </div>
  );
}

describe('useConversationScopeControls', () => {
  beforeEach(() => {
    store.runsByThread = {};
    store.upsertThread.mockReset();
    router.push.mockReset();
    router.replace.mockReset();
    routedOrganization.status = 'matched';
    routedOrganization.switchOrganization.mockReset();
    routedOrganization.switchOrganization.mockImplementation(
      async (organizationId: string) =>
        routedOrganization.organizations.find(
          (organization) => organization.id === organizationId,
        )?.slug ?? null,
    );
    api.updateThreadContext.mockResolvedValue({
      ...activeThread,
      brandId: 'brand-b',
      contextVersion: 4,
    });
    api.getThread.mockResolvedValue(activeThread);
    window.sessionStorage.clear();
    window.localStorage.clear();
  });

  it('creates the conversation with the picks made before it existed', async () => {
    const modelChoices = { image: { choiceId: 'hd', modelKey: '' } } as const;
    const created = { ...activeThread, brandId: 'brand-b', id: 'thread-new' };
    api.createThread.mockResolvedValue(created);
    useAgentChatStore.setState({
      draftModelChoices: modelChoices,
      threads: [created as never],
    });
    render(<Harness activeThreadOverride={null} />);

    fireEvent.click(
      await screen.findByRole('button', { name: 'Select Brand B' }),
    );

    await waitFor(() =>
      expect(store.setActiveThread).toHaveBeenCalledWith('thread-new'),
    );
    expect(api.createThread).toHaveBeenCalledWith({
      brandId: 'brand-b',
      modelChoices,
    });
    const { draftModelChoices, threads } = useAgentChatStore.getState();
    expect(threads[0]?.modelChoices).toEqual(modelChoices);
    expect(draftModelChoices).toEqual({});
  });

  it('mutates only authoritative thread context when an authorized brand is selected', async () => {
    render(<Harness />);

    expect(await screen.findByText('Acme · Brand A')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Select Brand B' }));

    await waitFor(() =>
      expect(api.updateThreadContext).toHaveBeenCalledWith('thread-1', {
        brandId: 'brand-b',
        expectedContextVersion: 3,
      }),
    );
    expect(store.upsertThread).toHaveBeenCalledWith(
      expect.objectContaining({ brandId: 'brand-b', contextVersion: 4 }),
    );
    expect(router.push).toHaveBeenCalledWith(
      '/acme/brand-b/library/assets?thread=thread-1',
    );
  });

  it('blocks consequential controls after another tab publishes a newer version', async () => {
    api.getThread.mockResolvedValue({
      ...activeThread,
      brandId: 'brand-b',
      contextVersion: 4,
    });
    render(<Harness />);

    window.dispatchEvent(
      new StorageEvent('storage', {
        key: 'genfeed:agent-thread-context:v1:thread-1',
        newValue: JSON.stringify({
          brandId: 'brand-b',
          contextVersion: 4,
          organizationId: 'org-1',
          threadId: 'thread-1',
        }),
      }),
    );

    expect(await screen.findByText('blocked')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Synchronize scope' }));

    await waitFor(() => expect(screen.getByText('ready')).toBeInTheDocument());
    expect(router.replace).toHaveBeenCalledWith(
      '/acme/brand-b/library/assets?thread=thread-1',
    );
  });

  it('requires active work to stop before organization scope can change', async () => {
    store.runsByThread = {
      __new__: {
        isGenerating: false,
        runId: null,
        startedAt: null,
        status: 'running',
      },
    };
    render(<Harness />);

    fireEvent.click(
      await screen.findByRole('button', { name: 'Select Other' }),
    );

    expect(
      screen.getByText('Stop active work before switching scope'),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Start clean thread' }),
    ).toBeDisabled();
    expect(routedOrganization.switchOrganization).not.toHaveBeenCalled();
  });

  it("prefers an authorized route brand over the thread's own brand", async () => {
    render(<Harness routeBrandId="brand-b" />);

    expect(await screen.findByText('Acme · Brand B')).toBeInTheDocument();
  });

  it('falls back to Organization-wide when the route brand is not authorized', async () => {
    render(<Harness routeBrandId="brand-unauthorized" />);

    expect(
      await screen.findByText('Acme · Organization-wide'),
    ).toBeInTheDocument();
  });

  it('leaves an Organization-wide thread unchanged when the route names no brand', async () => {
    render(
      <Harness activeThreadOverride={{ ...activeThread, brandId: null }} />,
    );

    expect(
      await screen.findByText('Acme · Organization-wide'),
    ).toBeInTheDocument();
  });
});
