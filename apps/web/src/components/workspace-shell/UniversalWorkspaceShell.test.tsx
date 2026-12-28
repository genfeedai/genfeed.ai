import {
  ContextSidebarPanel,
  ContextSidebarProvider,
  useContextSidebar,
} from '@contexts/ui/context-sidebar-context';
import type { WorkspacePanelTab } from '@props/ui/workspace-panel.props';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import type { ButtonProps } from '@ui/primitives/button';
import {
  type AnchorHTMLAttributes,
  type ReactNode,
  useMemo,
  useState,
} from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';
import {
  AGENT_DOCK_STORAGE_KEY,
  AgentDockProvider,
  useAgentDock,
} from '@contexts/ui/agent-dock-context';
import AgentOutputShell from '@ui/layout/agent-output-layout/AgentOutputShell';
import { isAgentDockRoute } from '@/lib/workspace-shell/agent-dock-routes';
import { useRegisterWorkspaceSurfaceAdapter } from './WorkspaceSurfaceAdapterContext';

vi.mock('@/lib/workspace-shell/agent-dock-routes', async (original) => {
  const actual =
    await original<typeof import('@/lib/workspace-shell/agent-dock-routes')>();
  return { ...actual, isAgentDockRoute: vi.fn(actual.isAgentDockRoute) };
});

vi.mock('@/components/workspace-shell/agent-thread-directory.provider', () => ({
  useAgentThreadDirectory: () => threadDirectory,
}));
const threadDirectory = vi.hoisted(() => ({
  hasLoadFailed: false,
  isLoading: false,
  paging: {
    hasMore: false,
    isLoadingMore: false,
    loadAll: vi.fn(),
    loadMore: vi.fn(),
  },
  resolution: {
    hasMoreResolved: false,
    isLoadingMoreResolved: false,
    isLoadingResolved: false,
    loadMoreResolved: vi.fn(),
    resolvedThreads: [],
  },
  retryLoad: vi.fn(),
}));
vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import(
    '../../../tests/next-intl.stub'
  );
  return { useLocale: () => 'en-US', useTranslations: translateFromCatalog };
});

// The composer renders scope controls itself; the mocked provider only
// records what the shell hands it.
const viewer = vi.hoisted(() => ({ canReadBrandData: true }));
vi.mock(
  '@/hooks/navigation/use-has-no-assigned-brand/use-has-no-assigned-brand',
  () => ({ useCanReadBrandData: () => viewer.canReadBrandData }),
);
const composerShell = vi.hoisted(() => ({
  scopeControls: null as unknown,
}));
const navigation = vi.hoisted(() => ({
  pathname: '/acme/~/agent/thread-1',
  searchParams: new URLSearchParams(),
}));
// Organization settings the shell reads; cloud with release preview by default.
const organization = vi.hoisted(() => ({
  settings: {
    hasOrganizationBilling: true,
    isReleasePreviewEnabled: true,
  } as { hasOrganizationBilling: boolean; isReleasePreviewEnabled?: boolean },
  settingsLoading: false,
}));
const router = vi.hoisted(() => ({
  back: vi.fn(),
  push: vi.fn(),
  replace: vi.fn(),
}));
const agentState = vi.hoisted(() => ({
  activeThreadId: 'thread-1' as string | null,
  seedComposer: vi.fn(),
  threads: [
    {
      brandId: 'brand-1' as string | null,
      contextVersion: 3,
      id: 'thread-1',
    },
  ],
  updateThread: vi.fn(),
}));
const agentActions = vi.hoisted(() => ({
  cacheConversation: vi.fn(),
  resetActiveConversationState: vi.fn(),
  setActiveThread: vi.fn(),
}));
const updateThreadContext = vi.hoisted(() => vi.fn());
const agentApiService = {
  updateThreadContext,
} as never;

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import(
    '../../../tests/next-intl.stub'
  );

  return { useLocale: () => 'en-US', useTranslations: translateFromCatalog };
});

vi.mock('@genfeedai/agent/components/ConversationDockPanel', () => ({
  ConversationDockPanel: () => <div data-testid="dock-conversation" />,
}));

vi.mock('@genfeedai/agent', () => ({
  ConversationComposerShellProvider: ({
    artifactReferences,
    brandId,
    canReadBrandData,
    children,
    dispatchAction,
    draftScopeKey,
    isComposerVisible,
    placement,
    portalTarget,
    scopeControls,
  }: {
    artifactReferences?: ReadonlyArray<{
      reference: { recordId: string };
    }>;
    brandId?: string;
    canReadBrandData?: boolean;
    children: ReactNode;
    dispatchAction: (invocation: {
      action: {
        isConsequentialProposal: boolean;
        label: string;
        name: string;
        requiredScope: string;
        route: string;
      };
      arguments: string;
    }) => void;
    draftScopeKey: string;
    isComposerVisible?: boolean;
    placement?: string;
    portalTarget?: HTMLElement | null;
    scopeControls?: ReactNode;
  }) => (
    <div
      ref={() => {
        composerShell.scopeControls = scopeControls;
      }}
      data-composer-brand={brandId}
      data-composer-brand-data={String(canReadBrandData)}
      data-composer-references={artifactReferences
        ?.map((item) => item.reference.recordId)
        .join(',')}
      data-composer-visible={String(isComposerVisible)}
      data-composer-placement={placement}
      data-composer-target={
        portalTarget?.dataset.testid ??
        portalTarget?.parentElement?.dataset.testid ??
        (portalTarget ? 'unknown' : 'inline')
      }
      data-draft-scope={draftScopeKey}
    >
      {children}
      <button
        aria-label="Dispatch publish action"
        onClick={() =>
          dispatchAction({
            action: {
              isConsequentialProposal: true,
              label: 'Publish',
              name: 'publish',
              requiredScope: 'brand',
              route: '/publishing/approvals',
            },
            arguments: 'post-1',
          })
        }
        type="button"
      />
      <button
        aria-label="Dispatch workflow action"
        onClick={() =>
          dispatchAction({
            action: {
              isConsequentialProposal: false,
              label: 'Workflow',
              name: 'workflow',
              requiredScope: 'brand',
              route: '/automation/workflows',
            },
            arguments: '',
          })
        }
        type="button"
      />
      <button
        aria-label="Dispatch forged publish action"
        onClick={() =>
          dispatchAction({
            action: {
              isConsequentialProposal: true,
              label: 'Publish',
              name: 'publish',
              requiredScope: 'brand',
              route: '/publishing/calendar',
            },
            arguments: 'post-1',
          })
        }
        type="button"
      />
      <button
        aria-label="Dispatch remix action"
        onClick={() =>
          dispatchAction({
            action: {
              isConsequentialProposal: false,
              label: 'Remix',
              name: 'remix',
              requiredScope: 'brand',
              route: '/publishing/remix',
            },
            arguments: '',
          })
        }
        type="button"
      />
    </div>
  ),
  getConversationComposerAction: (name: string) => {
    if (name === 'publish' || name === 'remix') {
      return {
        isConsequentialProposal: name === 'publish',
        label: name === 'publish' ? 'Publish' : 'Remix',
        name,
        requiredScope: 'brand',
        route:
          name === 'publish' ? '/publishing/approvals' : '/publishing/remix',
      };
    }
    if (name === 'workflow') {
      return {
        isConsequentialProposal: false,
        label: 'Workflow',
        name: 'workflow',
        requiredScope: 'brand',
        route: '/automation/workflows',
      };
    }
    return null;
  },
  resolveConversationComposerDestinationHref: ({
    activeHref,
    orgHref,
    route,
    routeBrandSlug,
    selectedBrandSlug,
  }: {
    activeHref: (href: string) => string;
    orgHref: (href: string) => string;
    route: string;
    routeBrandSlug?: string;
    selectedBrandSlug?: string;
  }) =>
    routeBrandSlug?.trim() || selectedBrandSlug?.trim()
      ? activeHref(route)
      : orgHref(route),
  useAgentChatStore: Object.assign(
    (selector: (state: typeof agentState) => unknown) =>
      selector({ ...agentState, ...agentActions }),
    {
      getState: () => ({ ...agentState, ...agentActions }),
    },
  ),
}));

vi.mock(
  '@app/(protected)/[orgSlug]/~/agent/AgentWorkspaceLayoutClient',
  () => ({
    AgentWorkspaceLayoutClient: ({ children }: { children: ReactNode }) => (
      <>{children}</>
    ),
  }),
);

vi.mock('@hooks/navigation/use-org-url', () => ({
  useOrgUrl: () => ({
    activeHref: (href: string) => `/acme/moonrise${href}`,
    brandSlug: navigation.pathname.includes('/moonrise/') ? 'moonrise' : '',
    href: (href: string) => `/acme/moonrise${href}`,
    orgHref: (href: string) => `/acme/~${href}`,
    orgSlug: navigation.pathname.split('/').filter(Boolean)[0] ?? '',
  }),
}));

vi.mock('@contexts/user/brand-context/brand-context', () => ({
  useBrand: () => ({
    brandId: 'brand-1',
    brands: [
      { id: 'brand-1', label: 'Brand One', organization: { id: 'org-1' } },
      {
        id: 'brand-analytics-route',
        label: 'Analytics Brand',
        organization: { id: 'org-1' },
      },
    ],
    organizationId: 'org-1',
    settings: organization.settings,
    settingsLoading: organization.settingsLoading,
  }),
}));

vi.mock('@/features/library-remix/LibraryPickerOverlay', () => ({
  default: ({
    onSelect,
  }: {
    onSelect: (reference: {
      brandId: string;
      kind: 'ingredient';
      organizationId: string;
      recordId: string;
      serializer: 'ingredient';
    }) => void;
  }) => (
    <button
      onClick={() =>
        onSelect({
          brandId: 'brand-1',
          kind: 'ingredient',
          organizationId: 'org-1',
          recordId: 'ingredient-1',
          serializer: 'ingredient',
        })
      }
      type="button"
    >
      Select Library source
    </button>
  ),
}));

vi.mock('next/navigation', () => ({
  usePathname: () => navigation.pathname,
  useRouter: () => router,
  useSearchParams: () => navigation.searchParams,
}));

vi.mock('next/link', () => ({
  default: ({
    children,
    href,
    onClick,
    ...props
  }: {
    children: ReactNode;
    href: string;
  } & AnchorHTMLAttributes<HTMLAnchorElement>) => (
    <a
      href={href}
      onClick={(event) => {
        // jsdom cannot follow the navigation; the shell's own handler still
        // has to run so the transition stamp is observable.
        event.preventDefault();
        onClick?.(event);
      }}
      {...props}
    >
      {children}
    </a>
  ),
}));

vi.mock('@ui/primitives/button', async () => {
  const { forwardRef } = await import('react');

  return {
    Button: forwardRef<HTMLButtonElement, ButtonProps>(function MockButton(
      {
        ariaLabel,
        children,
        onClick,
        withWrapper: _withWrapper,
        textTransform: _textTransform,
        ...props
      },
      ref,
    ) {
      return (
        <button
          ref={ref}
          type="button"
          aria-label={ariaLabel}
          onClick={onClick}
          {...props}
        >
          {children}
        </button>
      );
    }),
  };
});

vi.mock('@ui/primitives/drawer', () => ({
  Drawer: ({ children, open }: { children: ReactNode; open?: boolean }) =>
    open ? children : null,
  DrawerContent: ({ children, id }: { children: ReactNode; id?: string }) => (
    <div id={id}>{children}</div>
  ),
  DrawerDescription: ({ children }: { children: ReactNode }) => (
    <p>{children}</p>
  ),
  DrawerHeader: ({ children }: { children: ReactNode }) => (
    <div>{children}</div>
  ),
  DrawerTitle: ({ children }: { children: ReactNode }) => <h2>{children}</h2>,
}));

// The inbox is covered by NotificationInboxPanel.test.tsx; the shell only
// decides when it is on screen.
vi.mock('@/components/shell/NotificationInboxPanel', () => ({
  default: ({
    isActive,
    onNavigate,
  }: {
    isActive: boolean;
    onNavigate?: () => void;
  }) => (
    <section
      aria-label="Notifications"
      hidden={!isActive}
      id="workspace-notifications-panel"
    >
      <a href="/acme/~/agent/thread-1" onClick={onNavigate}>
        Open notification
      </a>
    </section>
  ),
}));

vi.mock('@/lib/workspace-shell/workspace-shell-telemetry', () => ({
  captureWorkspaceShellError: vi.fn(),
  captureWorkspaceShellOverlayAbandonment: vi.fn(),
  captureWorkspaceShellRestorationFailure: vi.fn(),
  captureWorkspaceShellScopeCorrection: vi.fn(),
  captureWorkspaceShellTransition: vi.fn(),
}));

import {
  type AnalyticsWorkspaceSurfaceAdapterState,
  useAnalyticsWorkspaceSurfaceAdapter,
} from '@/features/analytics/work-surface/analytics-workspace-surface-adapter-context';
import { captureWorkspaceShellTransition } from '@/lib/workspace-shell/workspace-shell-telemetry';

vi.mock('@/features/workflows/workspace/WorkflowSurfaceInspector', () => ({
  WorkflowSurfaceInspector: ({
    contextVersion,
    pathname,
    threadId,
  }: {
    contextVersion?: number;
    pathname: string;
    threadId: string | null;
  }) => (
    <div
      data-inspector-context-version={String(contextVersion)}
      data-inspector-pathname={pathname}
      data-inspector-thread={String(threadId)}
    >
      Workflow surface inspector
    </div>
  ),
}));

vi.mock('@/features/workflows/workspace/WorkflowPickerOverlay', () => ({
  WorkflowPickerOverlay: ({
    onAttachWorkflow,
  }: {
    onAttachWorkflow: (workflow: { id: string; label: string }) => void;
  }) => (
    <div>
      <p>Authorized workflow picker</p>
      <button
        onClick={() =>
          onAttachWorkflow({ id: 'workflow-1', label: 'Launch brief' })
        }
        type="button"
      >
        Attach Launch brief
      </button>
    </div>
  ),
}));

// The roster needs a query client and a session; its own spec covers it.
vi.mock('./use-agent-thread-members', () => ({
  useAgentThreadMembers: () => ({
    isLoading: false,
    members: [],
    membersById: new Map(),
  }),
}));

vi.mock('./use-conversation-scope-controls', () => ({
  useConversationScopeControls: () => ({
    contextLabel: 'Acme · Organization-wide',
    isConsequentiallyBlocked: false,
    scopeControls: (
      <>
        <span>Thread scope</span>
        <button type="button">Switch organization</button>
      </>
    ),
    scopeStatus: <span>Scope out of sync</span>,
  }),
}));

import UniversalWorkspaceShell from './UniversalWorkspaceShell';

function AnalyticsAdapterFixture() {
  const adapter = useMemo<AnalyticsWorkspaceSurfaceAdapterState>(
    () => ({
      composerContext: <span>Visible analytics query</span>,
      contextLabel: 'Canvas · Post analytics',
      key: 'analytics:/analytics/posts',
      surfaceKey: 'analytics',
    }),
    [],
  );
  useAnalyticsWorkspaceSurfaceAdapter(adapter);
  return <div>Post analytics canvas</div>;
}

/** Stands in for `/analytics/brands/:id`, which resolves a route-scoped brand. */
function AnalyticsBrandRouteAdapterFixture({
  brandId,
}: {
  readonly brandId: string;
}) {
  const adapter = useMemo<AnalyticsWorkspaceSurfaceAdapterState>(
    () => ({
      brandId,
      composerContext: null,
      contextLabel: 'Canvas · Brand analytics',
      key: `analytics:/analytics/brands/${brandId}`,
      surfaceKey: 'analytics',
    }),
    [brandId],
  );
  useAnalyticsWorkspaceSurfaceAdapter(adapter);
  return <div>Brand analytics canvas</div>;
}

const contextHandle: { current: ReturnType<typeof useContextSidebar> } = {
  current: null,
};

/** What the topbar's Context toggle reaches when no shell panel is registered. */
function ContextHandleProbe() {
  contextHandle.current = useContextSidebar();
  return null;
}

function DismissibleSelectionSurface() {
  const [isSelected, setIsSelected] = useState(true);

  return (
    <>
      <ContextHandleProbe />
      <ContextSidebarPanel
        onClose={() => setIsSelected(false)}
        selection={
          isSelected
            ? {
                id: 'asset-1',
                kind: 'asset',
                origin: 'user',
                subtitle: 'flux-dev',
                title: 'Image',
              }
            : null
        }
      >
        <p>Asset detail</p>
      </ContextSidebarPanel>
      <div>Library grid</div>
    </>
  );
}

function FocusableSelectionSurface() {
  const [selected, setSelected] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setSelected(true)}>
        Inspect image
      </button>
      <ContextHandleProbe />
      <ContextSidebarPanel
        onClose={() => setSelected(false)}
        selection={
          selected
            ? {
                id: 'image-focus',
                kind: 'asset',
                origin: 'user',
                title: 'Image',
              }
            : null
        }
      >
        <button type="button">Inspector action</button>
      </ContextSidebarPanel>
    </>
  );
}

function ResizableSelectionSurface() {
  return (
    <ContextSidebarPanel
      onClose={() => {}}
      selection={{
        id: 'asset-1',
        kind: 'asset',
        origin: 'user',
        subtitle: 'flux-dev',
        title: 'Image',
      }}
    >
      <p>Asset detail</p>
    </ContextSidebarPanel>
  );
}

function LayoutSelectionSurface() {
  return (
    <>
      <ContextHandleProbe />
      <ContextSidebarPanel
        onClose={() => {}}
        selection={{
          id: 'asset-1',
          kind: 'asset',
          origin: 'user',
          title: 'Image',
        }}
      >
        <p>Asset detail</p>
      </ContextSidebarPanel>
    </>
  );
}

function StudioAdapterSurface() {
  useRegisterWorkspaceSurfaceAdapter({
    contextLabel: 'Studio · Storyboard · Launch visual',
    references: [
      {
        label: 'Launch visual · v2',
        reference: {
          brandId: 'brand-studio',
          kind: 'ingredient',
          organizationId: 'org-acme',
          recordId: 'ingredient-1',
          serializer: 'ingredient',
        },
      },
    ],
    scope: {
      brandId: 'brand-studio',
      organizationId: 'org-acme',
    },
    surfaceKey: 'studio-specialized',
  });
  return <div>Studio canvas</div>;
}

function DockSelectionSurface() {
  return (
    <ContextSidebarPanel
      onClose={() => {}}
      selection={{
        id: 'asset-1',
        kind: 'asset',
        origin: 'user',
        title: 'Image',
      }}
    >
      <p>Asset detail</p>
    </ContextSidebarPanel>
  );
}

type DockProbeProps = {
  readonly onDock: (dock: ReturnType<typeof useAgentDock>) => void;
};

function DockProbe({ onDock }: DockProbeProps) {
  onDock(useAgentDock());
  return null;
}

/** The topbar's Chat and Context toggles reach the panel through the dock. */
function showPanelView(
  dock: ReturnType<typeof useAgentDock>,
  view: WorkspacePanelTab,
) {
  act(() => dock?.panel?.selectView(view));
}

describe('UniversalWorkspaceShell', () => {
  beforeEach(() => {
    navigation.pathname = '/acme/~/agent/thread-1';
    navigation.searchParams = new URLSearchParams();
    organization.settings = {
      hasOrganizationBilling: true,
      isReleasePreviewEnabled: true,
    };
    organization.settingsLoading = false;
    agentState.activeThreadId = 'thread-1';
    agentState.threads[0].brandId = 'brand-1';
    agentState.threads[0].contextVersion = 3;
    agentState.updateThread.mockClear();
    agentState.updateThread.mockImplementation(
      (
        _threadId: string,
        patch: { brandId?: string; contextVersion?: number },
      ) => {
        Object.assign(agentState.threads[0], patch);
      },
    );
    updateThreadContext.mockReset();
    updateThreadContext.mockResolvedValue({
      brandId: 'brand-studio',
      contextVersion: 4,
      id: 'thread-1',
    });
    agentActions.resetActiveConversationState.mockClear();
    window.matchMedia = vi.fn().mockImplementation((query: string) => ({
      addEventListener: vi.fn(),
      addListener: vi.fn(),
      dispatchEvent: vi.fn(),
      matches: false,
      media: query,
      onchange: null,
      removeEventListener: vi.fn(),
      removeListener: vi.fn(),
    }));
    agentActions.setActiveThread.mockReset();
    agentActions.setActiveThread.mockImplementation(
      (threadId: string | null) => {
        agentState.activeThreadId = threadId;
      },
    );
    agentState.seedComposer.mockClear();
    router.back.mockClear();
    router.push.mockClear();
    router.replace.mockClear();
    vi.mocked(captureWorkspaceShellTransition).mockClear();
  });

  it.each([true, false])(
    'tells the composer whether the viewer may read brand data (%s)',
    (canReadBrandData) => {
      viewer.canReadBrandData = canReadBrandData;
      const { container } = render(
        <UniversalWorkspaceShell agentApiService={agentApiService}>
          <div />
        </UniversalWorkspaceShell>,
      );

      expect(
        container.querySelector('[data-composer-brand-data]'),
      ).toHaveAttribute('data-composer-brand-data', String(canReadBrandData));
      viewer.canReadBrandData = true;
    },
  );

  it('renders the registered selection in the context sidebar until the page deselects', () => {
    navigation.pathname = '/acme/moonrise/library/assets';

    const { container } = render(
      <ContextSidebarProvider>
        <UniversalWorkspaceShell agentApiService={agentApiService}>
          <DismissibleSelectionSurface />
        </UniversalWorkspaceShell>
      </ContextSidebarProvider>,
    );

    const aside = container.querySelector('#workspace-context-inspector');
    expect(aside).not.toHaveAttribute('inert');
    expect(aside).not.toHaveAttribute('aria-hidden');
    const sidebar = screen.getByRole('complementary', {
      name: 'Side panel',
    });
    expect(
      within(sidebar).getByTestId('context-sidebar-title'),
    ).toHaveTextContent('Image');
    expect(
      within(sidebar).getByTestId('context-sidebar-outlet'),
    ).toHaveTextContent('Asset detail');

    // One 48px header row holds the title. The topbar's Context toggle opens
    // and closes the panel, so the row has no toggle or collapse control.
    const header = within(sidebar).getByTestId('context-sidebar-header');
    expect(header).toHaveClass('h-12');
    expect(
      within(header).queryByRole('button', { name: 'Close details' }),
    ).toBeNull();
    expect(
      within(sidebar).queryByRole('button', { name: 'Collapse details' }),
    ).toBeNull();
    expect(within(sidebar).queryByTestId('workspace-panel-header')).toBeNull();

    act(() => contextHandle.current?.close());

    expect(screen.queryByText('Asset detail')).toBeNull();
    expect(
      container.querySelector('#workspace-context-inspector'),
    ).toHaveAttribute('inert');
    expect(
      container.querySelector('#workspace-context-inspector'),
    ).toHaveAttribute('aria-hidden', 'true');
  });

  it('returns focus to the asset after closing its sidebar', () => {
    navigation.pathname = '/acme/moonrise/library/assets';
    render(
      <ContextSidebarProvider>
        <UniversalWorkspaceShell agentApiService={agentApiService}>
          <FocusableSelectionSurface />
        </UniversalWorkspaceShell>
      </ContextSidebarProvider>,
    );
    const asset = screen.getByRole('button', { name: 'Inspect image' });
    act(() => asset.focus());
    fireEvent.click(asset);
    act(() => screen.getByRole('button', { name: 'Inspector action' }).focus());
    act(() => contextHandle.current?.close());
    expect(asset).toHaveFocus();
  });

  it('keeps the context sidebar rail closed and inert with no selection', () => {
    navigation.pathname = '/acme/moonrise/workspace';

    const { container } = render(
      <ContextSidebarProvider>
        <UniversalWorkspaceShell agentApiService={agentApiService}>
          <div>Workspace overview</div>
        </UniversalWorkspaceShell>
      </ContextSidebarProvider>,
    );

    const aside = container.querySelector('#workspace-context-inspector');
    expect(aside).toBeInTheDocument();
    expect(aside).toHaveAttribute('inert');
    expect(aside).toHaveAttribute('aria-hidden', 'true');
    expect(aside).toHaveStyle({
      minWidth: '0px',
      width: '0px',
    });
    expect(screen.queryByRole('tab')).not.toBeInTheDocument();
    expect(screen.queryByRole('separator')).not.toBeInTheDocument();
  });

  it('sizes the context sidebar rail to the default width and exposes the resize separator', () => {
    navigation.pathname = '/acme/moonrise/workspace';

    const { container } = render(
      <ContextSidebarProvider>
        <UniversalWorkspaceShell agentApiService={agentApiService}>
          <ResizableSelectionSurface />
        </UniversalWorkspaceShell>
      </ContextSidebarProvider>,
    );

    const inspectorContent = screen.getByTestId('workspace-inspector-content');
    expect(inspectorContent).toHaveStyle({
      minWidth: '400px',
      width: '400px',
    });
    expect(
      screen.getByRole('separator', { name: 'Resize details' }),
    ).toHaveAttribute('aria-valuenow', '400');
    expect(container.querySelector('#workspace-context-inspector')).toHaveStyle(
      { width: '400px' },
    );
  });

  it('attaches the open inspector to the content panel through the layout root', () => {
    navigation.pathname = '/acme/moonrise/workspace';

    const { container } = render(
      <div data-testid="layout-root" data-workspace-shell="true">
        <ContextSidebarProvider>
          <UniversalWorkspaceShell agentApiService={agentApiService}>
            <LayoutSelectionSurface />
          </UniversalWorkspaceShell>
        </ContextSidebarProvider>
      </div>,
    );

    const layoutRoot = screen.getByTestId('layout-root');
    const aside = container.querySelector('#workspace-context-inspector');
    // Open: a column of its own on the window's right edge, from the top of the
    // window to the bottom, its left border the divider from the page.
    expect(
      layoutRoot.style.getPropertyValue('--workspace-inspector-width'),
    ).toBe('400px');
    expect(aside).toHaveClass('bg-background', 'border-l', 'border-border');
    expect(aside).not.toHaveClass('rounded-lg', 'rounded-l-none');
    expect(aside?.getAttribute('style')).not.toContain('radius');
    expect(aside).toHaveClass(
      'fixed',
      'right-0',
      'bottom-0',
      'top-[var(--desktop-titlebar-height)]',
    );
    expect(aside).toHaveStyle({ width: '400px' });
    const content = screen.getByTestId('workspace-inspector-content');
    expect(aside).not.toHaveAttribute('data-motion');
    expect((aside as HTMLElement).style.transition).toBe('');
    expect(content.style.transition).toBe('');
    expect(content).toHaveStyle({ opacity: '1' });

    fireEvent.mouseDown(
      screen.getByRole('separator', { name: 'Resize details' }),
      { clientX: 500 },
    );
    fireEvent.mouseMove(window, { clientX: 460 });
    expect(aside).toHaveStyle({ width: '440px', minWidth: '440px' });
    expect(
      layoutRoot.style.getPropertyValue('--workspace-inspector-width'),
    ).toBe('440px');
    fireEvent.mouseUp(window);

    act(() => contextHandle.current?.close());

    expect(
      layoutRoot.style.getPropertyValue('--workspace-inspector-width'),
    ).toBe('0px');
    expect(aside).not.toHaveClass('border-l');
    expect(aside).toHaveStyle({
      minWidth: '0px',
      width: '0px',
    });
    expect(aside).toHaveAttribute('inert');
    expect(aside).toHaveAttribute('aria-hidden', 'true');
    expect((aside as HTMLElement).style.transition).toBe('');
    expect((aside as HTMLElement).style.transform).toBe('');
    expect(content.style.transition).toBe('');
    expect(content).toHaveStyle({
      width: '440px',
      opacity: '0',
    });
  });

  it('keeps the mobile drawer closed without a context sidebar selection', () => {
    navigation.pathname = '/acme/moonrise/workspace';

    const { container } = render(
      <ContextSidebarProvider>
        <UniversalWorkspaceShell agentApiService={agentApiService}>
          <div>Workspace overview</div>
        </UniversalWorkspaceShell>
      </ContextSidebarProvider>,
    );

    // The mocked Drawer renders nothing at all while closed — the mobile
    // drawer body (and its `id`) only exists once a selection opens it.
    expect(
      container.querySelector('#workspace-context-inspector-drawer'),
    ).not.toBeInTheDocument();
  });

  it('synchronizes a Studio adapter scope and exposes its typed reference', async () => {
    navigation.pathname = '/acme/moonrise/storyboard';
    navigation.searchParams = new URLSearchParams();
    agentState.threads[0].brandId = 'brand-previous';

    const view = render(
      <UniversalWorkspaceShell agentApiService={agentApiService}>
        <StudioAdapterSurface />
      </UniversalWorkspaceShell>,
    );

    await waitFor(() =>
      expect(updateThreadContext).toHaveBeenCalledWith(
        'thread-1',
        {
          brandId: 'brand-studio',
          expectedContextVersion: 3,
        },
        expect.any(AbortSignal),
      ),
    );
    await waitFor(() =>
      expect(agentState.updateThread).toHaveBeenCalledWith('thread-1', {
        brandId: 'brand-studio',
        contextVersion: 4,
      }),
    );
    view.rerender(
      <UniversalWorkspaceShell agentApiService={agentApiService}>
        <StudioAdapterSurface />
      </UniversalWorkspaceShell>,
    );
    expect(screen.queryByTestId('workspace-composer-slot')).toBeNull();
    expect(
      screen.getByText('Studio canvas').closest('[data-composer-brand]'),
    ).toHaveAttribute('data-composer-brand', 'brand-studio');
    expect(
      screen.getByText('Studio canvas').closest('[data-composer-references]'),
    ).toHaveAttribute('data-composer-references', 'ingredient-1');
    expect(
      screen.getByText('Studio canvas').closest('[data-composer-visible]'),
    ).toHaveAttribute('data-composer-visible', 'true');
    // The legacy inspector housing is gone and no bottom dock exists off the
    // agent route yet, so the composer has no portal target to render into.
    expect(
      screen.getByText('Studio canvas').closest('[data-composer-target]'),
    ).toHaveAttribute('data-composer-target', 'inline');
  });

  it('passes the selected brand to a new conversation composer', () => {
    navigation.pathname = '/acme/moonrise/agent/new';
    agentState.activeThreadId = null;

    render(
      <UniversalWorkspaceShell agentApiService={agentApiService}>
        <div>New conversation</div>
      </UniversalWorkspaceShell>,
    );

    expect(
      screen.getByText('New conversation').closest('[data-composer-brand]'),
    ).toHaveAttribute('data-composer-brand', 'brand-1');
  });

  it('keeps a conversation created from Studio out of the canonical URL', () => {
    navigation.pathname = '/acme/moonrise/storyboard';
    navigation.searchParams = new URLSearchParams();
    agentState.activeThreadId = null;

    const view = render(
      <UniversalWorkspaceShell agentApiService={agentApiService}>
        <div>Studio canvas</div>
      </UniversalWorkspaceShell>,
    );

    agentState.activeThreadId = 'thread-created-in-studio';
    view.rerender(
      <UniversalWorkspaceShell agentApiService={agentApiService}>
        <div>Studio canvas</div>
      </UniversalWorkspaceShell>,
    );

    // Thread identity is the agent store's, not the URL's. `/agent/:id` is the
    // only route that carries it in the path.
    expect(router.replace).not.toHaveBeenCalledWith(
      expect.stringContaining('thread='),
    );
  });

  it('binds the topbar brand on product routes without a surface adapter', async () => {
    navigation.pathname = '/acme/moonrise/publishing/overview';
    navigation.searchParams = new URLSearchParams();
    agentState.threads[0].brandId = null;

    render(
      <UniversalWorkspaceShell agentApiService={agentApiService}>
        <div>Publishing overview</div>
      </UniversalWorkspaceShell>,
    );

    expect(
      screen.getByText('Publishing overview').closest('[data-composer-brand]'),
    ).toHaveAttribute('data-composer-brand', 'brand-1');

    await waitFor(() =>
      expect(updateThreadContext).toHaveBeenCalledWith(
        'thread-1',
        {
          brandId: 'brand-1',
          expectedContextVersion: 3,
        },
        expect.any(AbortSignal),
      ),
    );
  });

  it('renders product-owned adapter context in the shared shell slots', async () => {
    navigation.pathname = '/acme/moonrise/analytics/posts';
    navigation.searchParams = new URLSearchParams();

    render(
      <UniversalWorkspaceShell agentApiService={agentApiService}>
        <AnalyticsAdapterFixture />
      </UniversalWorkspaceShell>,
    );

    expect(screen.getByText('Post analytics canvas')).toBeInTheDocument();
    await waitFor(() => {
      const controls = render(
        <div>{composerShell.scopeControls as ReactNode}</div>,
      );
      try {
        expect(controls.container).toHaveTextContent('Visible analytics query');
      } finally {
        controls.unmount();
      }
    });
    // Never developer copy: no raw `route:/…` breadcrumb and no `Registered
    // … adapter slot` fallback.
    expect(screen.queryByText(/adapter slot/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/^route:\//)).not.toBeInTheDocument();
  });

  it('rebinds the open thread when navigating to a brand analytics route', async () => {
    navigation.pathname = '/acme/~/analytics/brands/brand-analytics-route';
    navigation.searchParams = new URLSearchParams();
    agentState.threads[0].brandId = 'brand-previous';
    agentState.threads[0].contextVersion = 3;

    render(
      <UniversalWorkspaceShell agentApiService={agentApiService}>
        <AnalyticsBrandRouteAdapterFixture brandId="brand-analytics-route" />
      </UniversalWorkspaceShell>,
    );

    expect(screen.getByText('Brand analytics canvas')).toBeInTheDocument();
    await waitFor(() =>
      expect(updateThreadContext).toHaveBeenCalledWith(
        'thread-1',
        {
          brandId: 'brand-analytics-route',
          expectedContextVersion: 3,
        },
        expect.any(AbortSignal),
      ),
    );
  });

  it('never binds or syncs an analytics route brand that is not authorized', async () => {
    navigation.pathname = '/acme/~/analytics/brands/brand-unauthorized';
    navigation.searchParams = new URLSearchParams();
    agentState.threads[0].brandId = 'brand-previous';
    agentState.threads[0].contextVersion = 3;

    render(
      <UniversalWorkspaceShell agentApiService={agentApiService}>
        <AnalyticsBrandRouteAdapterFixture brandId="brand-unauthorized" />
      </UniversalWorkspaceShell>,
    );

    expect(screen.getByText('Brand analytics canvas')).toBeInTheDocument();
    expect(updateThreadContext).not.toHaveBeenCalled();
    expect(agentState.threads[0].brandId).toBe('brand-previous');
  });

  it('keeps an organization conversation route as its own canvas', () => {
    navigation.pathname = '/acme/~/agent/thread-1';

    render(
      <UniversalWorkspaceShell agentApiService={agentApiService}>
        <div data-testid="routed-conversation">Conversation</div>
      </UniversalWorkspaceShell>,
    );

    expect(screen.getByTestId('routed-conversation')).toHaveTextContent(
      'Conversation',
    );
    expect(
      screen.queryByRole('button', { name: 'Open workspace canvas' }),
    ).not.toBeInTheDocument();
    expect(router.push).not.toHaveBeenCalled();
  });

  it('keeps a brand conversation route as its own canvas', () => {
    navigation.pathname = '/acme/moonrise/agent/thread-1';

    render(
      <UniversalWorkspaceShell agentApiService={agentApiService}>
        <div data-testid="routed-conversation">Conversation</div>
      </UniversalWorkspaceShell>,
    );

    expect(screen.getByTestId('routed-conversation')).toHaveTextContent(
      'Conversation',
    );
    expect(
      screen.queryByRole('button', { name: 'Open workspace canvas' }),
    ).not.toBeInTheDocument();
    expect(router.push).not.toHaveBeenCalled();
  });

  it('preserves the existing new-conversation reset on canonical agent entry', () => {
    navigation.pathname = '/acme/~/agent';
    agentState.activeThreadId = 'stale-thread';

    render(
      <UniversalWorkspaceShell agentApiService={agentApiService}>
        <div>Routed agent page</div>
      </UniversalWorkspaceShell>,
    );

    expect(agentActions.setActiveThread).toHaveBeenCalledWith(null);
    expect(agentActions.resetActiveConversationState).toHaveBeenCalledTimes(1);
    // The shell frames the route, it no longer replaces it: the agent page is
    // the surface here, so its own children render.
    expect(screen.getByText('Routed agent page')).toBeInTheDocument();
  });

  it.each([
    '/acme/moonrise/playground',
    '/acme/~/agent/thread-1',
    '/acme/moonrise/workspace',
    '/acme/moonrise/publishing/calendar',
  ])('sizes %s to the space its header and banner leave', (pathname) => {
    navigation.pathname = pathname;

    render(
      <UniversalWorkspaceShell agentApiService={agentApiService}>
        <div>Page</div>
      </UniversalWorkspaceShell>,
    );

    const regions = screen.getByTestId('workspace-shell-regions');
    expect(regions.className).not.toContain('100dvh');
    expect(regions).toHaveClass('min-h-0', 'flex-1');
  });

  it('restores a registered overlay above the canvas from a direct URL load', () => {
    navigation.pathname = '/acme/moonrise/storyboard';
    navigation.searchParams = new URLSearchParams({
      overlay: 'workflow-picker',
    });

    render(
      <UniversalWorkspaceShell agentApiService={agentApiService}>
        <div>Studio</div>
      </UniversalWorkspaceShell>,
    );

    expect(screen.getByTestId('universal-workspace-shell')).toHaveAttribute(
      'data-shell-state',
      'overlay',
    );
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(screen.getByText('Studio')).toBeInTheDocument();
    expect(screen.getByText('Authorized workflow picker')).toBeInTheDocument();
    // The prompt bar stays in the dock behind the dialog; the dialog holds none.
    expect(
      screen.queryByTestId('workspace-overlay-composer-slot'),
    ).not.toBeInTheDocument();
    expect(
      screen.getByTestId('universal-workspace-shell').parentElement,
    ).toHaveAttribute('data-composer-visible', 'true');

    fireEvent.click(screen.getByRole('button', { name: 'Close' }));

    // Loaded straight from a URL, not pushed by this session: dismissal
    // replaces the overlay params rather than assuming an owned history entry.
    expect(router.back).not.toHaveBeenCalled();
    expect(router.replace).toHaveBeenCalledWith('/acme/moonrise/storyboard');
  });

  it('dispatches publish only as a trusted brand-scoped review route', () => {
    navigation.pathname = '/acme/moonrise/workspace';
    navigation.searchParams = new URLSearchParams();

    render(
      <UniversalWorkspaceShell agentApiService={agentApiService}>
        <div>Workspace</div>
      </UniversalWorkspaceShell>,
    );

    fireEvent.click(
      screen.getByRole('button', { name: 'Dispatch publish action' }),
    );

    expect(router.push).toHaveBeenCalledWith(
      '/acme/moonrise/publishing/approvals',
    );
  });

  it('opens and restores the trusted workflow picker without dialog graph UI', () => {
    navigation.pathname = '/acme/moonrise/workspace';
    navigation.searchParams = new URLSearchParams();

    const view = render(
      <UniversalWorkspaceShell agentApiService={agentApiService}>
        <div>Workspace</div>
      </UniversalWorkspaceShell>,
    );

    fireEvent.click(
      screen.getByRole('button', { name: 'Dispatch workflow action' }),
    );
    expect(router.push).toHaveBeenCalledWith(
      '/acme/moonrise/workspace?overlay=workflow-picker',
    );

    navigation.searchParams = new URLSearchParams({
      overlay: 'workflow-picker',
    });
    view.rerender(
      <UniversalWorkspaceShell agentApiService={agentApiService}>
        <div>Workspace</div>
      </UniversalWorkspaceShell>,
    );

    expect(screen.getByText('Authorized workflow picker')).toBeInTheDocument();
    expect(screen.queryByText(/graph editor/i)).not.toBeInTheDocument();

    fireEvent.click(
      screen.getByRole('button', { name: 'Attach Launch brief' }),
    );
    expect(agentState.seedComposer).toHaveBeenCalledWith(
      'Use the deterministic workflow “Launch brief” (workflow ID: workflow-1) for this request: ',
      'thread-1',
    );
    expect(router.back).toHaveBeenCalledTimes(1);
    expect(router.replace).not.toHaveBeenCalled();
  });

  it('opens a workflow without carrying an unrelated conversation into Run', () => {
    navigation.pathname = '/acme/moonrise/automation/workflows/workflow-1';
    navigation.searchParams = new URLSearchParams();
    agentState.activeThreadId = 'other-brand-thread';
    render(
      <AgentDockProvider>
        <UniversalWorkspaceShell agentApiService={agentApiService}>
          <div>Workflow graph editor</div>
        </UniversalWorkspaceShell>
      </AgentDockProvider>,
    );
    expect(agentState.activeThreadId).toBeNull();
  });

  it('pins nothing inside the canvas below the page header it already starts under', () => {
    navigation.pathname = '/acme/moonrise/workspace/tasks';
    navigation.searchParams = new URLSearchParams();

    render(
      <UniversalWorkspaceShell agentApiService={agentApiService}>
        <div>Task list</div>
      </UniversalWorkspaceShell>,
    );

    const canvas = screen.getByTestId('workspace-canvas-layout');
    expect(canvas).toHaveClass('overflow-auto');
    expect(canvas).toHaveClass('[--pinned-topbar-height:0px]');
    expect(canvas).toContainElement(screen.getByText('Task list'));
    // The fade follows the element that scrolls, so it must live inside it.
    expect(canvas).toContainElement(screen.getByTestId('scroll-fade-strip'));
  });

  it('gives canonical workflow editors focused canvas overflow ownership', () => {
    navigation.pathname = '/acme/moonrise/automation/workflows/workflow-1';
    navigation.searchParams = new URLSearchParams();

    render(
      <UniversalWorkspaceShell agentApiService={agentApiService}>
        <div>Workflow graph editor</div>
      </UniversalWorkspaceShell>,
    );

    expect(screen.getByTestId('workspace-canvas-layout')).toHaveClass(
      'overflow-hidden',
    );
    expect(screen.getByText('Workflow graph editor')).toBeInTheDocument();
    expect(screen.queryByTestId('scroll-fade-strip')).toBeNull();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it.each([
    ['/acme/moonrise/automation/workflows/workflow-1'],
    ['/acme/moonrise/automation/runs/run-1'],
  ])('leaves the workflow detail to the page on %s', (pathname) => {
    navigation.pathname = pathname;
    navigation.searchParams = new URLSearchParams();

    render(
      <UniversalWorkspaceShell agentApiService={agentApiService}>
        <div>Workflow canvas</div>
      </UniversalWorkspaceShell>,
    );

    // The automation layout registers the workflow or run as a context
    // sidebar selection; the shell no longer mounts (and polls) its own copy.
    expect(
      screen.queryByText('Workflow surface inspector'),
    ).not.toBeInTheDocument();
  });

  it('dispatches Remix through the authorized no-parameter Library overlay', () => {
    navigation.pathname = '/acme/moonrise/workspace';
    navigation.searchParams = new URLSearchParams();

    render(
      <UniversalWorkspaceShell agentApiService={agentApiService}>
        <div>Workspace</div>
      </UniversalWorkspaceShell>,
    );

    fireEvent.click(
      screen.getByRole('button', { name: 'Dispatch remix action' }),
    );

    expect(router.push).toHaveBeenCalledWith(
      '/acme/moonrise/workspace?overlay=library-picker',
    );
  });

  it('consumes a reauthorized Library reference into the canonical Remix route', () => {
    navigation.pathname = '/acme/moonrise/workspace';
    navigation.searchParams = new URLSearchParams({
      overlay: 'library-picker',
    });

    render(
      <UniversalWorkspaceShell agentApiService={agentApiService}>
        <div>Workspace</div>
      </UniversalWorkspaceShell>,
    );

    fireEvent.click(
      screen.getByRole('button', { name: 'Select Library source' }),
    );

    expect(router.replace).toHaveBeenCalledWith(
      '/acme/moonrise/playground?sourceArtifact=ingredient%3Aingredient-1',
    );
  });

  it('hands the composer each scope control once', () => {
    navigation.pathname = '/acme/moonrise/workspace';

    render(
      <UniversalWorkspaceShell
        agentApiService={agentApiService}
        composerScopeControls={<span>Scoped controls</span>}
      >
        <div>Conversation</div>
      </UniversalWorkspaceShell>,
    );

    const { container } = render(
      <div>{composerShell.scopeControls as ReactNode}</div>,
    );
    expect(container).toHaveTextContent(
      /^Thread scopeSwitch organizationScoped controls$/,
    );
  });

  it('preserves an unauthorized brand action instead of widening org scope', () => {
    navigation.pathname = '/acme/~/agent/thread-1';

    render(
      <UniversalWorkspaceShell agentApiService={agentApiService}>
        <div>Conversation</div>
      </UniversalWorkspaceShell>,
    );

    fireEvent.click(
      screen.getByRole('button', { name: 'Dispatch publish action' }),
    );

    expect(router.push).not.toHaveBeenCalledWith(
      expect.stringContaining('/publishing/approvals'),
    );
  });

  it('rejects forged command metadata instead of trusting the invocation', () => {
    navigation.pathname = '/acme/moonrise/workspace';

    render(
      <UniversalWorkspaceShell agentApiService={agentApiService}>
        <div>Workspace</div>
      </UniversalWorkspaceShell>,
    );

    fireEvent.click(
      screen.getByRole('button', { name: 'Dispatch forged publish action' }),
    );

    expect(router.push).not.toHaveBeenCalledWith(
      expect.stringContaining('view=calendar'),
    );
  });

  it('pushes a registered overlay so browser Back owns UI dismissal', () => {
    navigation.pathname = '/acme/moonrise/workspace';
    navigation.searchParams = new URLSearchParams();

    const view = render(
      <UniversalWorkspaceShell agentApiService={agentApiService}>
        <div>Workspace</div>
      </UniversalWorkspaceShell>,
    );

    fireEvent.click(
      screen.getByRole('button', { name: 'Dispatch remix action' }),
    );

    expect(router.push).toHaveBeenCalledWith(
      '/acme/moonrise/workspace?overlay=library-picker',
    );

    navigation.searchParams = new URLSearchParams({
      overlay: 'library-picker',
    });
    view.rerender(
      <UniversalWorkspaceShell agentApiService={agentApiService}>
        <div>Workspace</div>
      </UniversalWorkspaceShell>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));

    expect(router.back).toHaveBeenCalledTimes(1);
  });

  it('lets browser Back dismiss the overlay before the canvas', () => {
    navigation.pathname = '/acme/moonrise/workspace';
    navigation.searchParams = new URLSearchParams({
      overlay: 'library-picker',
    });

    const view = render(
      <UniversalWorkspaceShell agentApiService={agentApiService}>
        <div data-testid="underlying-canvas">Workspace</div>
      </UniversalWorkspaceShell>,
    );

    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(screen.getByTestId('underlying-canvas')).toBeInTheDocument();

    navigation.searchParams = new URLSearchParams();
    view.rerender(
      <UniversalWorkspaceShell agentApiService={agentApiService}>
        <div data-testid="underlying-canvas">Workspace</div>
      </UniversalWorkspaceShell>,
    );

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.getByTestId('underlying-canvas')).toBeInTheDocument();
    expect(router.push).not.toHaveBeenCalled();
    expect(router.replace).not.toHaveBeenCalled();
  });

  it('does not retain a conversation when the canonical organization changes', () => {
    const view = render(
      <UniversalWorkspaceShell agentApiService={agentApiService}>
        <div>Workspace</div>
      </UniversalWorkspaceShell>,
    );

    navigation.pathname = '/other-org/other-brand/workspace';
    navigation.searchParams = new URLSearchParams();
    view.rerender(
      <UniversalWorkspaceShell agentApiService={agentApiService}>
        <div>Other workspace</div>
      </UniversalWorkspaceShell>,
    );

    // A different organization is a different scope: the draft key resets to
    // a fresh, unthreaded scope rather than carrying the previous org's thread.
    expect(
      screen.getByTestId('universal-workspace-shell').parentElement,
    ).toHaveAttribute('data-draft-scope', 'other-org:new:0');
    expect(router.replace).not.toHaveBeenCalledWith(
      expect.stringContaining('thread=thread-1'),
    );
  });

  it('canonicalizes an unknown overlay without leaving the current route', () => {
    navigation.pathname = '/acme/moonrise/publishing/posts';
    navigation.searchParams = new URLSearchParams({
      overlay: 'untrusted-output',
      taskId: 'task-1',
    });

    render(
      <UniversalWorkspaceShell agentApiService={agentApiService}>
        <div>Approval queue</div>
      </UniversalWorkspaceShell>,
    );

    expect(router.replace).toHaveBeenCalledWith(
      '/acme/moonrise/publishing/posts?taskId=task-1',
    );
  });

  describe('agent dock', () => {
    let dock: ReturnType<typeof useAgentDock> = null;
    const recordDock = (value: ReturnType<typeof useAgentDock>) => {
      dock = value;
    };

    function renderWithDock(
      children: ReactNode = <DockProbe onDock={recordDock} />,
    ) {
      return render(
        <AgentDockProvider>
          <UniversalWorkspaceShell agentApiService={agentApiService}>
            {children}
          </UniversalWorkspaceShell>
        </AgentDockProvider>,
      );
    }

    beforeEach(() => {
      dock = null;
      window.localStorage.removeItem(AGENT_DOCK_STORAGE_KEY);
    });

    it('hosts a closed panel on product routes and mounts the conversation on first open', async () => {
      navigation.pathname = '/acme/moonrise/workspace';
      const { container } = renderWithDock();

      await waitFor(() => expect(dock?.isAvailable).toBe(true));
      expect(screen.queryByRole('region', { name: 'Agent' })).toBeNull();
      expect(
        container.querySelector('#workspace-context-inspector'),
      ).toHaveAttribute('inert');
      expect(screen.queryByTestId('agent-page-promptbar')).toBeNull();
      expect(screen.queryByTestId('dock-conversation')).toBeNull();

      act(() => dock?.open());

      const region = screen.getByRole('region', { name: 'Agent' });
      expect(
        await within(region).findByTestId('dock-conversation'),
      ).toBeVisible();
      expect(
        container.querySelector('#workspace-context-inspector'),
      ).not.toHaveAttribute('inert');
      expect(screen.getByTestId('workspace-panel-title')).toHaveTextContent(
        'Chat',
      );
      expect(dock?.panel?.activeView).toBe('agent');
      expect(
        screen.getByTestId('agent-dock-composer-slot').closest('section'),
      ).toBe(region);
      expect(
        document.querySelector('[data-composer-placement]'),
      ).toHaveAttribute('data-composer-placement', 'dock');

      // Closing keeps the conversation mounted so drafts and runs survive.
      act(() => dock?.close());
      expect(screen.queryByRole('region', { name: 'Agent' })).toBeNull();
      expect(dock?.panel?.activeView).toBeNull();
      expect(screen.getByTestId('dock-conversation')).toBeInTheDocument();
    });

    it('offers Chat by the route rule the topbar reserves its button with', async () => {
      const dockRoute = vi.mocked(isAgentDockRoute);
      const realRule = dockRoute.getMockImplementation();
      dockRoute.mockReturnValue(false);
      try {
        navigation.pathname = '/acme/moonrise/workspace';
        renderWithDock();

        await waitFor(() => expect(dock).not.toBeNull());
        expect(dock?.isAvailable).toBe(false);
        expect(screen.queryByTestId('agent-dock')).toBeNull();
      } finally {
        dockRoute.mockReset();
        if (realRule) dockRoute.mockImplementation(realRule);
      }
    });

    it('opts a split page out of the dock and hosts the conversation in its left column', async () => {
      navigation.pathname = '/acme/moonrise/storyboard/run-1';
      const { container } = renderWithDock(
        <>
          <DockProbe onDock={recordDock} />
          <AgentOutputShell>
            <p>Board output</p>
          </AgentOutputShell>
        </>,
      );

      await screen.findByTestId('agent-output-layout');
      // No second Chat toggle: the dock is off and the right rail stays shut.
      expect(dock?.isAvailable).toBe(false);
      expect(
        container.querySelector('#workspace-context-inspector'),
      ).toHaveAttribute('inert');
      expect(screen.queryByTestId('agent-dock')).toBeNull();
      expect(
        document.querySelector('[data-composer-placement]'),
      ).toHaveAttribute('data-composer-placement', 'surface');

      const agentPane = screen.getByTestId('agent-output-agent-pane');
      expect(
        await within(agentPane).findByTestId('dock-conversation'),
      ).toBeVisible();
      const outputPane = screen.getByTestId('agent-output-output-pane');
      expect(within(outputPane).getByText('Board output')).toBeVisible();
      // No tab strip on the output, and no Context toggle while nothing is
      // selected: there is nothing to show in it.
      expect(within(outputPane).queryByRole('tab')).toBeNull();
      expect(dock?.panel?.canShowContext).toBe(false);
    });

    it('reaches the threads past the loaded page from the list of a split page', async () => {
      navigation.pathname = '/acme/moonrise/storyboard/run-1';
      threadDirectory.paging.hasMore = true;
      try {
        renderWithDock(
          <AgentOutputShell>
            <p>Board output</p>
          </AgentOutputShell>,
        );
        fireEvent.click(
          await screen.findByTestId('agent-output-threads-toggle'),
        );

        fireEvent.click(
          await screen.findByRole('button', { name: 'Load more' }),
        );
        expect(threadDirectory.paging.loadMore).toHaveBeenCalledWith(null);

        fireEvent.click(screen.getByRole('button', { name: 'Search threads' }));
        fireEvent.change(screen.getByLabelText('Search threads'), {
          target: { value: 'conversation 38' },
        });
        expect(threadDirectory.paging.loadAll).toHaveBeenCalledTimes(1);
      } finally {
        threadDirectory.paging.hasMore = false;
      }
    });

    it('opens a selected record inside the output pane of a split page', async () => {
      navigation.pathname = '/acme/moonrise/storyboard/run-1';
      const { container } = render(
        <ContextSidebarProvider>
          <AgentDockProvider>
            <UniversalWorkspaceShell agentApiService={agentApiService}>
              <AgentOutputShell>
                <p>Board output</p>
              </AgentOutputShell>
              <ContextSidebarPanel
                selection={{
                  id: 'shot-3',
                  kind: 'asset',
                  origin: 'user',
                  title: 'Shot 3',
                }}
              >
                <p>Shot 3 detail</p>
              </ContextSidebarPanel>
            </UniversalWorkspaceShell>
          </AgentDockProvider>
        </ContextSidebarProvider>,
      );

      const outputPane = await screen.findByTestId('agent-output-output-pane');
      await waitFor(() =>
        expect(within(outputPane).getByText('Shot 3 detail')).toBeVisible(),
      );
      expect(within(outputPane).getByText('Board output')).not.toBeVisible();
      // Detail never opens the global right rail on a split page.
      expect(
        container.querySelector('#workspace-context-inspector'),
      ).toHaveAttribute('inert');
    });

    it('does not reopen the output pane Context when the page selects on its own after losing its selection', async () => {
      navigation.pathname = '/acme/moonrise/storyboard/run-1';
      const tree = (origin: 'automatic' | 'user' | null) => (
        <ContextSidebarProvider>
          <AgentDockProvider>
            <UniversalWorkspaceShell agentApiService={agentApiService}>
              <DockProbe onDock={recordDock} />
              <AgentOutputShell>
                <p>Board output</p>
              </AgentOutputShell>
              {origin ? (
                <ContextSidebarPanel
                  selection={{
                    id: 'shot-3',
                    kind: 'asset',
                    origin,
                    title: 'Shot 3',
                  }}
                >
                  <p>Shot 3 detail</p>
                </ContextSidebarPanel>
              ) : null}
            </UniversalWorkspaceShell>
          </AgentDockProvider>
        </ContextSidebarProvider>
      );
      const { rerender } = render(tree(null));
      await waitFor(() => expect(dock?.isAvailable).toBe(false));

      rerender(tree('automatic'));
      showPanelView(dock, 'details');
      const outputPane = await screen.findByTestId('agent-output-output-pane');
      expect(within(outputPane).getByText('Shot 3 detail')).toBeVisible();

      rerender(tree(null));
      await waitFor(() => expect(dock?.panel?.canShowContext).toBe(false));
      expect(dock?.panel?.activeView).toBeNull();
      rerender(tree('automatic'));

      await waitFor(() => expect(dock?.panel?.canShowContext).toBe(true));
      expect(dock?.panel?.activeView).toBeNull();
      expect(within(outputPane).getByText('Board output')).toBeVisible();
    });

    it('offers no Context toggle but keeps real History without a selection', async () => {
      navigation.pathname = '/acme/moonrise/workspace';
      renderWithDock();
      await waitFor(() => expect(dock?.isAvailable).toBe(true));
      act(() => dock?.open());
      await screen.findByTestId('dock-conversation');
      expect(screen.getAllByTestId('workspace-panel-header')).toHaveLength(1);
      expect(dock?.panel?.canShowContext).toBe(false);
      fireEvent.click(screen.getByRole('button', { name: 'History' }));
      expect(screen.getByTestId('workspace-panel-title')).toHaveTextContent(
        'History',
      );
      expect(screen.getByTestId('agent-dock-history')).toBeVisible();
      expect(screen.getByRole('button', { name: 'Untitled' })).toHaveAttribute(
        'aria-current',
        'true',
      );
      fireEvent.click(screen.getByRole('button', { name: 'Back to chat' }));
      expect(screen.getByRole('region', { name: 'Agent' })).toBeVisible();
    });

    it('uses one compact header and reveals automatic selected-record Details from Context', async () => {
      navigation.pathname = '/acme/moonrise/workspace';
      window.matchMedia = vi.fn().mockImplementation((query: string) => ({
        addEventListener: vi.fn(),
        addListener: vi.fn(),
        dispatchEvent: vi.fn(),
        matches: query === '(max-width: 767px)',
        media: query,
        onchange: null,
        removeEventListener: vi.fn(),
        removeListener: vi.fn(),
      }));
      render(
        <ContextSidebarProvider>
          <AgentDockProvider>
            <UniversalWorkspaceShell agentApiService={agentApiService}>
              <DockProbe onDock={recordDock} />
              <ContextSidebarPanel
                selection={{
                  id: 'asset-automatic',
                  kind: 'asset',
                  origin: 'automatic',
                  title: 'Automatically selected asset',
                }}
              >
                <p>Automatic asset detail</p>
              </ContextSidebarPanel>
            </UniversalWorkspaceShell>
          </AgentDockProvider>
        </ContextSidebarProvider>,
      );
      await waitFor(() => expect(dock?.isAvailable).toBe(true));
      expect(screen.queryByRole('dialog')).toBeNull();
      act(() => dock?.open());
      await screen.findByTestId('workspace-panel-header');
      expect(screen.getAllByTestId('workspace-panel-header')).toHaveLength(1);
      showPanelView(dock, 'details');
      expect(await screen.findByText('Automatic asset detail')).toBeVisible();
      expect(
        document.getElementById('workspace-context-inspector-drawer'),
      ).toBeNull();
      expect(screen.queryByTestId('workspace-panel-header')).toBeNull();
      showPanelView(dock, 'agent');
      expect(screen.getByTestId('dock-conversation')).toBeVisible();
      expect(screen.getAllByTestId('workspace-panel-header')).toHaveLength(1);
      act(() => dock?.panel?.close());
      await waitFor(() =>
        expect(screen.queryByTestId('workspace-panel-header')).toBeNull(),
      );
    });

    it('does not report a context left open at a wider size as visible on phones', async () => {
      navigation.pathname = '/acme/moonrise/workspace';
      let isCompact = false;
      const changeListeners = new Set<() => void>();
      window.matchMedia = vi.fn().mockImplementation((query: string) => ({
        addEventListener: (_: string, listener: () => void) =>
          changeListeners.add(listener),
        addListener: vi.fn(),
        dispatchEvent: vi.fn(),
        get matches() {
          return isCompact && query === '(max-width: 767px)';
        },
        media: query,
        onchange: null,
        removeEventListener: (_: string, listener: () => void) =>
          changeListeners.delete(listener),
        removeListener: vi.fn(),
      }));
      render(
        <ContextSidebarProvider>
          <AgentDockProvider>
            <UniversalWorkspaceShell agentApiService={agentApiService}>
              <DockProbe onDock={recordDock} />
              <DockSelectionSurface />
            </UniversalWorkspaceShell>
          </AgentDockProvider>
        </ContextSidebarProvider>,
      );
      await waitFor(() => expect(dock?.isAvailable).toBe(true));
      expect(dock?.panel?.activeView).toBe('details');

      // Narrowing the window removes the rail. Nothing is open in a sheet, so
      // the topbar toggle must not read as pressed.
      isCompact = true;
      act(() => {
        for (const listener of changeListeners) listener();
      });
      await waitFor(() => expect(dock?.panel?.activeView).toBeNull());

      showPanelView(dock, 'details');
      expect(await screen.findByText('Asset detail')).toBeVisible();
      expect(dock?.panel?.activeView).toBe('details');
    });

    it('shares the panel between the agent and the selection details as views', async () => {
      navigation.pathname = '/acme/moonrise/workspace';

      render(
        <ContextSidebarProvider>
          <AgentDockProvider>
            <UniversalWorkspaceShell agentApiService={agentApiService}>
              <DockProbe onDock={recordDock} />
              <DockSelectionSurface />
            </UniversalWorkspaceShell>
          </AgentDockProvider>
        </ContextSidebarProvider>,
      );
      await waitFor(() => expect(dock?.isAvailable).toBe(true));

      // A selection brings Context forward while the agent is closed.
      expect(screen.queryByTestId('workspace-panel-header')).toBeNull();
      expect(dock?.panel?.activeView).toBe('details');
      expect(screen.getByText('Asset detail')).toBeVisible();

      // Opening the agent brings the conversation forward; Details stays.
      act(() => dock?.open());
      const region = screen.getByRole('region', { name: 'Agent' });
      expect(
        await within(region).findByTestId('dock-conversation'),
      ).toBeVisible();
      expect(screen.getByTestId('workspace-panel-title')).toHaveTextContent(
        'Chat',
      );

      showPanelView(dock, 'details');
      expect(screen.queryByRole('region', { name: 'Agent' })).toBeNull();
      expect(screen.getByText('Asset detail')).toBeVisible();
      // The conversation stays mounted behind the Details tab.
      expect(screen.getByTestId('dock-conversation')).toBeInTheDocument();

      showPanelView(dock, 'agent');
      expect(screen.getByRole('region', { name: 'Agent' })).toBeVisible();
    });

    it('closes the panel when the page loses the selection its Context tab shows', async () => {
      navigation.pathname = '/acme/moonrise/workspace';
      const { rerender } = render(
        <ContextSidebarProvider>
          <AgentDockProvider>
            <UniversalWorkspaceShell agentApiService={agentApiService}>
              <DockProbe onDock={recordDock} />
              <DockSelectionSurface />
            </UniversalWorkspaceShell>
          </AgentDockProvider>
        </ContextSidebarProvider>,
      );
      await waitFor(() => expect(dock?.isAvailable).toBe(true));
      act(() => dock?.open());
      showPanelView(dock, 'details');
      expect(dock?.panel?.activeView).toBe('details');

      // Navigating to a page with no selection leaves no Context toggle to
      // close the panel with, so the panel closes itself.
      rerender(
        <ContextSidebarProvider>
          <AgentDockProvider>
            <UniversalWorkspaceShell agentApiService={agentApiService}>
              <DockProbe onDock={recordDock} />
            </UniversalWorkspaceShell>
          </AgentDockProvider>
        </ContextSidebarProvider>,
      );

      await waitFor(() => expect(dock?.panel?.activeView).toBeNull());
      expect(
        screen.getByRole('complementary', { hidden: true }),
      ).toHaveAttribute('aria-hidden', 'true');

      // Chat still opens from its own toggle afterwards.
      showPanelView(dock, 'agent');
      expect(dock?.panel?.activeView).toBe('agent');
      expect(screen.getByRole('region', { name: 'Agent' })).toBeVisible();
    });

    it('brings Chat forward from open and the shortcut after the page loses its selection', async () => {
      navigation.pathname = '/acme/moonrise/workspace';
      const tree = (hasSelection: boolean) => (
        <ContextSidebarProvider>
          <AgentDockProvider>
            <UniversalWorkspaceShell agentApiService={agentApiService}>
              <DockProbe onDock={recordDock} />
              {hasSelection ? <DockSelectionSurface /> : null}
            </UniversalWorkspaceShell>
          </AgentDockProvider>
        </ContextSidebarProvider>
      );
      const { rerender } = render(tree(true));
      await waitFor(() => expect(dock?.isAvailable).toBe(true));
      act(() => dock?.open());
      showPanelView(dock, 'details');
      rerender(tree(false));
      await waitFor(() => expect(dock?.panel?.activeView).toBeNull());

      // A sent message opens the dock: the reply must be on screen.
      act(() => dock?.open());
      expect(dock?.panel?.activeView).toBe('agent');

      rerender(tree(true));
      showPanelView(dock, 'details');
      rerender(tree(false));
      await waitFor(() => expect(dock?.panel?.activeView).toBeNull());

      // One press of the shortcut opens Chat, not two.
      act(() => {
        fireEvent.keyDown(window, { key: 'j', metaKey: true });
      });
      expect(dock?.panel?.activeView).toBe('agent');
      expect(screen.getByRole('region', { name: 'Agent' })).toBeVisible();
    });

    it('keeps the chat open when the page loses its selection', async () => {
      navigation.pathname = '/acme/moonrise/workspace';
      const { rerender } = render(
        <ContextSidebarProvider>
          <AgentDockProvider>
            <UniversalWorkspaceShell agentApiService={agentApiService}>
              <DockProbe onDock={recordDock} />
              <DockSelectionSurface />
            </UniversalWorkspaceShell>
          </AgentDockProvider>
        </ContextSidebarProvider>,
      );
      await waitFor(() => expect(dock?.isAvailable).toBe(true));
      act(() => dock?.open());
      showPanelView(dock, 'agent');
      expect(dock?.panel?.activeView).toBe('agent');

      rerender(
        <ContextSidebarProvider>
          <AgentDockProvider>
            <UniversalWorkspaceShell agentApiService={agentApiService}>
              <DockProbe onDock={recordDock} />
            </UniversalWorkspaceShell>
          </AgentDockProvider>
        </ContextSidebarProvider>,
      );

      await waitFor(() => expect(dock?.panel?.canShowContext).toBe(false));
      expect(dock?.panel?.activeView).toBe('agent');
    });

    it('reopens a collapsed selection when Context is chosen', async () => {
      navigation.pathname = '/acme/moonrise/workspace';

      render(
        <ContextSidebarProvider>
          <AgentDockProvider>
            <UniversalWorkspaceShell agentApiService={agentApiService}>
              <DockProbe onDock={recordDock} />
              <ContextSidebarPanel
                onClose={() => {}}
                selection={{
                  id: 'asset-1',
                  kind: 'asset',
                  origin: 'user',
                  title: 'Image',
                }}
              >
                <p>Asset detail</p>
              </ContextSidebarPanel>
            </UniversalWorkspaceShell>
          </AgentDockProvider>
        </ContextSidebarProvider>,
      );
      await waitFor(() => expect(dock?.isAvailable).toBe(true));
      act(() => dock?.open());

      // Close the panel while preserving the page selection, then reopen Chat.
      showPanelView(dock, 'details');
      act(() => dock?.panel?.close());
      expect(
        screen.getByRole('complementary', { hidden: true }),
      ).toHaveAttribute('aria-hidden', 'true');
      act(() => dock?.open());
      expect(screen.getByTestId('workspace-panel-title')).toHaveTextContent(
        'Chat',
      );

      showPanelView(dock, 'details');

      expect(dock?.panel?.activeView).toBe('details');
      expect(screen.getByText('Asset detail')).toBeVisible();
    });

    it('closes the agent from the topbar toggle, not from a panel control', async () => {
      navigation.pathname = '/acme/moonrise/workspace';
      renderWithDock();
      await waitFor(() => expect(dock?.isAvailable).toBe(true));
      act(() => dock?.open());

      expect(screen.queryByRole('button', { name: 'Close panel' })).toBeNull();
      act(() => dock?.panel?.close());

      expect(dock?.isOpen).toBe(false);
    });

    describe('notifications view', () => {
      it('opens the inbox in the right panel and closes it from the same toggle', async () => {
        navigation.pathname = '/acme/moonrise/workspace';
        const { container } = renderWithDock();
        await waitFor(() => expect(dock?.isAvailable).toBe(true));
        expect(
          screen.queryByRole('region', { name: 'Notifications' }),
        ).toBeNull();

        showPanelView(dock, 'notifications');

        expect(dock?.panel?.activeView).toBe('notifications');
        expect(
          screen.getByRole('region', { name: 'Notifications' }),
        ).toBeVisible();
        expect(
          container.querySelector('#workspace-context-inspector'),
        ).not.toHaveAttribute('inert');
        expect(screen.queryByTestId('workspace-panel-header')).toBeNull();

        act(() => dock?.panel?.close());

        expect(dock?.panel?.activeView).toBeNull();
        expect(
          container.querySelector('#workspace-context-inspector'),
        ).toHaveAttribute('inert');
      });

      it('dismisses notifications on navigation while preserving same-page filter changes', async () => {
        navigation.pathname = '/acme/moonrise/workspace/inbox';
        const { rerender } = renderWithDock();
        await waitFor(() => expect(dock?.isAvailable).toBe(true));
        showPanelView(dock, 'notifications');
        navigation.searchParams = new URLSearchParams('status=all');
        const shell = (
          <AgentDockProvider>
            <UniversalWorkspaceShell agentApiService={agentApiService}>
              <DockProbe onDock={recordDock} />
            </UniversalWorkspaceShell>
          </AgentDockProvider>
        );
        rerender(shell);
        expect(
          screen.getByRole('region', { name: 'Notifications' }),
        ).toBeVisible();
        navigation.pathname = '/acme/moonrise/library/assets';
        rerender(
          <AgentDockProvider>
            <UniversalWorkspaceShell agentApiService={agentApiService}>
              <DockProbe onDock={recordDock} />
            </UniversalWorkspaceShell>
          </AgentDockProvider>,
        );
        expect(
          screen.queryByRole('region', { name: 'Notifications' }),
        ).toBeNull();
      });

      it('sits over an open conversation and reveals it again when closed', async () => {
        navigation.pathname = '/acme/moonrise/workspace';
        renderWithDock();
        await waitFor(() => expect(dock?.isAvailable).toBe(true));
        act(() => dock?.open());
        await screen.findByTestId('dock-conversation');

        showPanelView(dock, 'notifications');
        expect(
          screen.getByRole('region', { name: 'Notifications' }),
        ).toBeVisible();
        expect(screen.queryByRole('region', { name: 'Agent' })).toBeNull();
        // The conversation stays mounted behind it.
        expect(screen.getByTestId('dock-conversation')).toBeInTheDocument();

        act(() => dock?.panel?.close());
        expect(dock?.panel?.activeView).toBe('agent');
        expect(screen.getByRole('region', { name: 'Agent' })).toBeVisible();
        expect(dock?.isOpen).toBe(true);
      });

      it('gives way to a conversation opened elsewhere', async () => {
        navigation.pathname = '/acme/moonrise/workspace';
        renderWithDock();
        await waitFor(() => expect(dock?.isAvailable).toBe(true));

        showPanelView(dock, 'notifications');
        // ⌘J, a sent message or an attached record all open the dock directly.
        act(() => dock?.open());

        expect(dock?.panel?.activeView).toBe('agent');
        expect(
          screen.queryByRole('region', { name: 'Notifications' }),
        ).toBeNull();
      });

      it('gives way to Context', async () => {
        navigation.pathname = '/acme/moonrise/workspace';
        render(
          <ContextSidebarProvider>
            <AgentDockProvider>
              <UniversalWorkspaceShell agentApiService={agentApiService}>
                <DockProbe onDock={recordDock} />
                <DockSelectionSurface />
              </UniversalWorkspaceShell>
            </AgentDockProvider>
          </ContextSidebarProvider>,
        );
        await waitFor(() => expect(dock?.isAvailable).toBe(true));

        showPanelView(dock, 'notifications');
        showPanelView(dock, 'details');
        expect(dock?.panel?.activeView).toBe('details');
        expect(screen.getByText('Asset detail')).toBeVisible();
      });

      it('opens on a conversation page, where the dock itself is off', async () => {
        navigation.pathname = '/acme/~/agent/thread-1';
        const { container } = renderWithDock();
        await waitFor(() => expect(dock?.panel).not.toBeNull());

        showPanelView(dock, 'notifications');

        expect(
          screen.getByRole('region', { name: 'Notifications' }),
        ).toBeVisible();
        expect(
          container.querySelector('#workspace-context-inspector'),
        ).not.toHaveAttribute('inert');
      });

      it('opens as a bottom sheet on phones and dismisses when a notification opens', async () => {
        navigation.pathname = '/acme/moonrise/workspace';
        window.matchMedia = vi.fn().mockImplementation((query: string) => ({
          addEventListener: vi.fn(),
          addListener: vi.fn(),
          dispatchEvent: vi.fn(),
          matches: query === '(max-width: 767px)',
          media: query,
          onchange: null,
          removeEventListener: vi.fn(),
          removeListener: vi.fn(),
        }));
        renderWithDock();
        await waitFor(() => expect(dock?.isAvailable).toBe(true));
        act(() => dock?.open());

        showPanelView(dock, 'notifications');

        // One sheet at a time: the conversation sheet makes way.
        expect(dock?.isOpen).toBe(false);
        const region = screen.getByRole('region', { name: 'Notifications' });
        expect(region).toBeVisible();
        fireEvent.click(
          within(region).getByRole('link', { name: 'Open notification' }),
        );
        expect(dock?.panel?.activeView).toBeNull();
      });
    });

    it('renders scope notices in the dock without the scope switchers', async () => {
      navigation.pathname = '/acme/moonrise/workspace';
      renderWithDock();
      await waitFor(() => expect(dock?.isAvailable).toBe(true));

      act(() => dock?.open());

      const scope = screen.getByTestId('agent-dock-scope');
      expect(scope).toHaveTextContent('Scope out of sync');
      expect(scope).not.toHaveTextContent('Switch organization');
    });

    it('never hosts the dock on the conversation route and closes it there', async () => {
      window.localStorage.setItem(
        AGENT_DOCK_STORAGE_KEY,
        JSON.stringify({ isOpen: true }),
      );
      navigation.pathname = '/acme/~/agent/thread-1';
      renderWithDock();

      await waitFor(() => expect(dock?.isOpen).toBe(false));
      expect(dock?.isAvailable).toBe(false);
      expect(screen.queryByTestId('agent-dock')).toBeNull();
    });

    it('opens the full conversation from the dock header', async () => {
      navigation.pathname = '/acme/moonrise/workspace';
      renderWithDock();
      await waitFor(() => expect(dock?.isAvailable).toBe(true));
      act(() => dock?.open());

      fireEvent.click(screen.getByRole('button', { name: 'Open full page' }));

      expect(router.push).toHaveBeenCalledWith(
        expect.stringMatching(/^\/acme\/moonrise\/agent\//),
      );
    });

    it('offers Open full page to a cloud organization with nothing released', async () => {
      organization.settings = {
        hasOrganizationBilling: true,
        isReleasePreviewEnabled: false,
      };
      navigation.pathname = '/acme/moonrise/workspace';
      renderWithDock();
      await waitFor(() => expect(dock?.isAvailable).toBe(true));
      act(() => dock?.open());

      expect(screen.getByRole('button', { name: 'New thread' })).toBeVisible();
      expect(
        screen.getByRole('button', { name: 'Open full page' }),
      ).toBeVisible();
    });

    it('offers Open full page while organization settings load', async () => {
      organization.settingsLoading = true;
      navigation.pathname = '/acme/moonrise/workspace';
      renderWithDock();
      await waitFor(() => expect(dock?.isAvailable).toBe(true));
      act(() => dock?.open());

      expect(
        screen.getByRole('button', { name: 'Open full page' }),
      ).toBeVisible();
    });

    it('attaches a record to the dock draft with its brand and opens the dock', async () => {
      navigation.pathname = '/acme/moonrise/workspace';
      renderWithDock();
      await waitFor(() => expect(dock?.isAvailable).toBe(true));

      let isAttached = false;
      act(() => {
        isAttached =
          dock?.attachContent({
            brandId: 'brand-1',
            contentTitle: 'Spring launch still',
            contentType: 'image',
            id: 'ingredient-1',
            kind: 'ingredient',
          }) ?? false;
      });

      expect(isAttached).toBe(true);
      expect(dock?.isOpen).toBe(true);
      const draftScope = document
        .querySelector('[data-draft-scope]')
        ?.getAttribute('data-draft-scope');
      expect(
        window.sessionStorage.getItem(
          `genfeed:conversation-composer:v1:${draftScope}`,
        ),
      ).toContain('ingredient-1');
      // The record keeps the brand the page stamped on it.
      expect(
        window.sessionStorage.getItem(
          `genfeed:conversation-composer:v1:${draftScope}`,
        ),
      ).toContain('"brandId":"brand-1"');
    });
  });
});
