'use client';

import { AgentWorkspaceLayoutClient } from '@app/(protected)/[orgSlug]/~/agent/AgentWorkspaceLayoutClient';
import { useAgentDock } from '@contexts/ui/agent-dock-context';
import { AgentOutputHostContext } from '@contexts/ui/agent-output-host-context';
import { useBrand } from '@contexts/user/brand-context/brand-context';
import {
  getBrandEntityId,
  getBrandOrganizationId,
} from '@contexts/user/brand-context/brand-context.helpers';
import {
  type AgentApiService,
  type ConversationComposerActionInvocation,
  type ConversationComposerDispatchResult,
  ConversationComposerShellProvider,
  getConversationComposerAction,
  resolveConversationComposerDestinationHref,
  useAgentChatStore,
} from '@genfeedai/agent';
import { buildConversationComposerDraftScopeKey } from '@genfeedai/agent/stores/conversation-composer-draft.store';
import {
  APP_ROUTES,
  WORKFLOW_CANVAS_MODAL_PARAM,
  withModalParam,
} from '@genfeedai/contracts/constants';
import type {
  AgentArtifactReference,
  WorkspaceShellOverlayRequest,
} from '@genfeedai/contracts/interfaces';
import { buildContextualRemixHref } from '@genfeedai/utils/url/contextual-remix-url.util';
import { cn } from '@helpers/formatting/cn/cn.util';
import { useOrgUrl } from '@hooks/navigation/use-org-url';
import type { AgentOutputHostValue } from '@props/ui/agent-output-shell.props';
import dynamic from 'next/dynamic';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import {
  type ReactNode,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import DesktopNotificationsBridge from '@/components/desktop/DesktopNotificationsBridge';
import ScrollFadeStrip from '@/components/layouts/app/ScrollFadeStrip';
import SidePanelChat from '@/components/side-panel/SidePanelChat';
import SidePanelDetails from '@/components/side-panel/SidePanelDetails';
import SidePanelFrame from '@/components/side-panel/SidePanelFrame';
import SidePanelTabContent from '@/components/side-panel/SidePanelTabContent';
import { useSidePanel } from '@/components/side-panel/side-panel.context';
import {
  AnalyticsWorkspaceSurfaceAdapterProvider,
  useActiveAnalyticsWorkspaceSurfaceAdapter,
} from '@/features/analytics/work-surface/analytics-workspace-surface-adapter-context';
import { useCreativeToolPanel } from '@/features/creative-tools/use-creative-tool-panel';
import {
  type ResearchWorkspaceSurfaceAdapterRegistration,
  ResearchWorkspaceSurfaceAdapterRegistrationContext,
} from '@/features/research/work-surface/research-workspace-surface-adapter-context';
import type { WorkflowSummary } from '@/features/workflows/services/workflow-api';
import { WorkflowPickerOverlay } from '@/features/workflows/workspace/WorkflowPickerOverlay';
import { resolveWorkflowSurfaceRoute } from '@/features/workflows/workspace/workflow-surface-routing';
import { useCanReadBrandData } from '@/hooks/navigation/use-has-no-assigned-brand/use-has-no-assigned-brand';
import {
  appendSearchParamsToHref,
  buildAgentThreadHref,
  normalizeProtectedPathname,
} from '@/lib/navigation/operator-shell';
import {
  isAgentDockRoute,
  isAgentRoute as isAgentPathname,
} from '@/lib/workspace-shell/agent-dock-routes';
import { isAgentOutputRoute } from '@/lib/workspace-shell/agent-output-routes';
import {
  canLaunchComposerCanvas,
  canvasLaunchDispatchedResult,
  canvasLaunchUnavailableResult,
  resolveNamedComposerOverlay,
  resolveTrustedComposerAction,
} from '@/lib/workspace-shell/workspace-composer-action.util';
import { resolveWorkspaceOverlayLaunch } from '@/lib/workspace-shell/workspace-overlay-launcher';
import {
  removeWorkspaceShellOverlayParams,
  restoreWorkspaceShellLocation,
  type WorkspaceShellLocation,
  type WorkspaceShellState,
} from '@/lib/workspace-shell/workspace-shell-location';
import {
  getWorkspaceShellOverlayRegistration,
  resolveWorkspaceShellRoute,
} from '@/lib/workspace-shell/workspace-shell-registry';
import {
  captureWorkspaceShellError,
  captureWorkspaceShellOverlayAbandonment,
  captureWorkspaceShellRestorationFailure,
  captureWorkspaceShellScopeCorrection,
  captureWorkspaceShellTransition,
} from '@/lib/workspace-shell/workspace-shell-telemetry';
import {
  resolveOverlayTelemetryUpdate,
  resolveWorkspaceShellTransition,
  shouldRestorePrimaryFocus,
} from '@/lib/workspace-shell/workspace-shell-transition.util';
import { resolveWorkspaceSurfaceLaunch } from '@/lib/workspace-shell/workspace-surface-launcher';
import AgentDock, { useAgentDockBody } from './AgentDock';
import { useAgentThreadDirectory } from './agent-thread-directory.provider';
import DirectoryThreadsPanel from './DirectoryThreadsPanel';
import { useAgentDockBridge } from './use-agent-dock-bridge';
import { useAgentDockThreads } from './use-agent-dock-threads';
import { useAgentFullPage } from './use-agent-full-page';
import { useConversationScopeControls } from './use-conversation-scope-controls';
import WorkspaceOverlayHost from './WorkspaceOverlayHost';
import { WorkspaceShellActionsProvider } from './WorkspaceShellActionsContext';
import {
  useActiveWorkspaceSurfaceAdapter,
  useActiveWorkspaceSurfacePresentationAdapter,
  useWorkspaceSurfaceAdapter,
  WorkspaceSurfaceAdapterProvider,
} from './WorkspaceSurfaceAdapterContext';
import { WORKSPACE_SHELL_HEIGHT_CLASSES } from './workspace-shell-height';

const loadConversationDockPanel = () =>
  import('@genfeedai/agent/components/ConversationDockPanel').then(
    (module) => module.ConversationDockPanel,
  );

const LazyWorkflowCanvasModal = dynamic(
  () => import('@/features/workflows/modal/WorkflowCanvasModal'),
  { ssr: false },
);
const LazyCreativeToolPanel = dynamic(
  () => import('@/features/creative-tools/CreativeToolPanel'),
  { ssr: false },
);
// The dock conversation (timeline, markdown, Tiptap composer, model pickers)
// renders only after the dock is first opened. Keeping it out of this chunk
// keeps ~2.3 MB of JS off the path every workspace page waits on.
const ConversationDockPanel = dynamic(loadConversationDockPanel, {
  loading: () => null,
});

type UniversalWorkspaceShellProps = {
  readonly agentApiService: AgentApiService;
  readonly children: ReactNode;
  readonly composerScopeControls?: ReactNode;
};

type UniversalWorkspaceShellContentProps = Pick<
  UniversalWorkspaceShellProps,
  'agentApiService' | 'children' | 'composerScopeControls'
>;

function requireWorkspaceShellLocation(
  location: WorkspaceShellLocation | null,
): WorkspaceShellLocation {
  if (!location) {
    throw new Error(
      'Universal workspace shell received an unregistered route.',
    );
  }

  return location;
}

function UniversalWorkspaceShellContent({
  agentApiService,
  children,
  composerScopeControls,
}: UniversalWorkspaceShellContentProps) {
  const rawPathname = usePathname();
  const searchParams = useSearchParams();
  const searchParamsString = searchParams.toString();
  const { back, push, replace } = useRouter();
  const { brandId, brands, organizationId, selectedBrand } = useBrand();
  const canReadBrandData = useCanReadBrandData();
  const { activeHref, brandSlug, href, orgHref, orgSlug } = useOrgUrl();
  const activeThreadId = useAgentChatStore((state) => state.activeThreadId);
  const activeSurfaceAdapter = useActiveAnalyticsWorkspaceSurfaceAdapter();
  const threads = useAgentChatStore((state) => state.threads);
  const updateThread = useAgentChatStore((state) => state.updateThread);
  const seedComposer = useAgentChatStore((state) => state.seedComposer);
  const activeWorkspaceSurfaceAdapter = useActiveWorkspaceSurfaceAdapter();
  const activeSurfacePresentationAdapter =
    useActiveWorkspaceSurfacePresentationAdapter();
  const normalizedPathname = useMemo(
    () => normalizeProtectedPathname(rawPathname),
    [rawPathname],
  );
  // The right column is the side panel. Chat is one of its tabs; it opens from
  // the panel's list or with ⌘J.
  const sidePanel = useSidePanel();
  const translateApp = useTranslations('common.appRail');
  const agentDock = useAgentDock();
  const dockBody = useAgentDockBody();
  const [composerPortalTarget, setComposerPortalTarget] =
    useState<HTMLElement | null>(null);
  const [researchSurfaceAdapter, setResearchSurfaceAdapter] = useState<{
    readonly registration: ResearchWorkspaceSurfaceAdapterRegistration;
    readonly token: symbol;
  } | null>(null);
  const primaryRegionRef = useRef<HTMLElement>(null);
  const contextReturnFocusRef = useRef<HTMLElement | null>(null);
  const previousPathnameRef = useRef<string | null>(null);
  const previousStateRef = useRef<WorkspaceShellState | null>(null);
  const pendingTransitionRef = useRef<
    | 'canvas_launch'
    | 'conversation_return'
    | 'overlay_dismiss'
    | 'overlay_open'
    | null
  >(null);
  const isOwnedOverlayEntryRef = useRef(false);
  const activeOverlayTelemetryClassRef = useRef<
    'library_picker' | 'notifications' | 'workflow_picker' | null
  >(null);
  const overlayCompletedRef = useRef(false);
  const hasOverlayReturnFocusRef = useRef(false);
  const overlayReturnFocusRef = useRef<HTMLElement | null>(null);

  const shellLocation = useMemo(
    () =>
      requireWorkspaceShellLocation(
        restoreWorkspaceShellLocation({
          pathname: rawPathname,
          searchParams: new URLSearchParams(searchParamsString),
        }),
      ),
    [rawPathname, searchParamsString],
  );

  const {
    canonicalSearchParams,
    isCanonical,
    overlay,
    restorationFailure,
    safeFallbackHref,
    state,
    surfaceKey,
    threadId,
  } = shellLocation;
  const overlayRegistration = useMemo(
    () => (overlay ? getWorkspaceShellOverlayRegistration(overlay.key) : null),
    [overlay],
  );
  const routeRegistration = useMemo(
    () => resolveWorkspaceShellRoute(normalizedPathname),
    [normalizedPathname],
  );
  const resolvedWorkspaceSurfaceAdapter =
    routeRegistration?.adapter.status === 'embedded' &&
    activeWorkspaceSurfaceAdapter?.registration.key ===
      routeRegistration.adapter.key &&
    activeWorkspaceSurfaceAdapter.registration.scope === routeRegistration.scope
      ? activeWorkspaceSurfaceAdapter
      : null;
  const resolvedSurfacePresentationAdapter =
    activeSurfacePresentationAdapter?.surfaceKey === surfaceKey
      ? activeSurfacePresentationAdapter
      : null;
  const effectiveSurfaceAdapter =
    activeSurfaceAdapter?.surfaceKey === surfaceKey
      ? activeSurfaceAdapter
      : null;
  const canonicalSearchParamsString = canonicalSearchParams.toString();
  // The conversation is a surface, not a shell state. `/agent/*` renders it as
  // its own canvas; every other surface reaches it through the inspector.
  const isAgentRoute = isAgentPathname(normalizedPathname);
  // Pages that render `AgentOutputShell` are the conversation's other half:
  // like `/agent`, the product dock stays off and the composer sits in flow.
  const isAgentOutputSurface = isAgentOutputRoute(normalizedPathname);
  const isUnthreadedConversation =
    normalizedPathname === APP_ROUTES.AGENT.ROOT ||
    normalizedPathname === APP_ROUTES.AGENT.NEW;
  const routeScope = rawPathname.split('/').filter(Boolean)[0] ?? '';
  const retainedThreadIdRef = useRef<string | null>(threadId);
  const previousRouteScopeRef = useRef(routeScope);
  const isSameRouteScope = previousRouteScopeRef.current === routeScope;
  const effectiveThreadId =
    threadId ??
    (!isAgentRoute && isSameRouteScope
      ? (retainedThreadIdRef.current ?? activeThreadId)
      : null);
  const currentHref = appendSearchParamsToHref(
    rawPathname,
    new URLSearchParams(searchParamsString),
  );
  const activeThread = useMemo(
    () => threads.find((thread) => thread.id === effectiveThreadId) ?? null,
    [effectiveThreadId, threads],
  );
  const registeredSurfaceAdapter = useWorkspaceSurfaceAdapter();
  const productSurfaceAdapter =
    registeredSurfaceAdapter?.surfaceKey === surfaceKey
      ? registeredSurfaceAdapter
      : null;
  // Brand binding priority for inspector conversations on product routes:
  // 1) product surface adapter (studio/review scoped brand)
  // 2) workspace surface adapter
  // 3) analytics surface adapter's route-derived brand (e.g. /analytics/
  //    brands/:id and its /platforms/:platform child) — an explicit route
  //    scope, so it rebinds the thread the same way (1) and (2) do
  // 4) topbar-selected brand — so Publishing/Overview threads get a brand without
  //    an adapter. Without this, chat runs brandless and the model asks "which
  //    brand?" even though the brand switcher already has a selection.
  const surfaceBrandId = productSurfaceAdapter?.scope.brandId;
  const rawAnalyticsRouteBrandId = effectiveSurfaceAdapter?.brandId ?? null;
  // Unlike (1) and (2), which come from already-authorized product state, the
  // analytics adapter's brand is parsed straight from the URL — a stale link,
  // a deleted brand, or another org's id must never bind or sync. Falling
  // through (rather than blocking the chain) lets the topbar brand still
  // apply when the route names one we can't authorize.
  const analyticsRouteBrandId =
    rawAnalyticsRouteBrandId &&
    brands.some(
      (brand) =>
        getBrandEntityId(brand) === rawAnalyticsRouteBrandId &&
        getBrandOrganizationId(brand) === organizationId,
    )
      ? rawAnalyticsRouteBrandId
      : null;
  const topbarBrandId = brandId || null;
  const bindingBrandId =
    surfaceBrandId ??
    resolvedWorkspaceSurfaceAdapter?.brandId ??
    analyticsRouteBrandId ??
    topbarBrandId;
  const isSurfaceScopeAligned = Boolean(
    !activeThread ||
      !bindingBrandId ||
      !activeThread.brandId ||
      activeThread.brandId === bindingBrandId,
  );
  // Sync when an explicit surface brand disagrees with the thread, or when the
  // thread is unbound and the shell has a brand to attach (topbar / adapter).
  const targetSyncBrandId =
    surfaceBrandId ??
    resolvedWorkspaceSurfaceAdapter?.brandId ??
    analyticsRouteBrandId ??
    (!activeThread?.brandId ? topbarBrandId : null);
  const surfaceScopeKey =
    activeThread &&
    targetSyncBrandId &&
    activeThread.brandId !== targetSyncBrandId
      ? `${activeThread.id}:${activeThread.contextVersion}:${targetSyncBrandId}`
      : null;
  const surfaceReferences = isSurfaceScopeAligned
    ? productSurfaceAdapter?.references
    : undefined;
  const activeThreadContextVersion = activeThread?.contextVersion;
  const activeThreadIdForScope = activeThread?.id;
  const workflowSurfaceRoute = useMemo(
    () =>
      resolveWorkflowSurfaceRoute(
        rawPathname,
        new URLSearchParams(searchParamsString),
      ),
    [rawPathname, searchParamsString],
  );
  // These routes own their scrolling, so the canvas itself never scrolls.
  const isCanvasFixed =
    isAgentRoute || isAgentOutputSurface || workflowSurfaceRoute.isGraphCanvas;
  // The full-page agent composer is an in-flow footer of the conversation
  // column. An absolute dock on this shell is what clips the bar when the
  // page height settles on reload. Product routes keep the composer with the
  // conversation in the inspector. Overlays temporarily take the portal.

  const draftScopeKey = buildConversationComposerDraftScopeKey(
    orgSlug,
    effectiveThreadId,
    activeThread?.contextVersion,
  );
  // Human-readable breadcrumb leaf resolved from the route registry
  // (param-interpolated), never the raw `route:/…` pattern from `routeKey`.
  const inspectorBreadcrumbLabel =
    routeRegistration?.breadcrumb.leafLabel ?? 'Workspace';
  const shellContextLabel =
    resolvedSurfacePresentationAdapter?.contextLabel ??
    (state === 'overlay'
      ? 'Overlay · conversation connected'
      : isAgentRoute
        ? 'Conversation'
        : `Canvas · ${inspectorBreadcrumbLabel}`);
  const activeResearchSurfaceAdapter =
    researchSurfaceAdapter?.registration.surfaceKey === surfaceKey
      ? researchSurfaceAdapter.registration
      : null;

  const registerSurfaceAdapter = useCallback(
    (registration: ResearchWorkspaceSurfaceAdapterRegistration) => {
      if (registration.surfaceKey !== surfaceKey) {
        return () => undefined;
      }

      const token = Symbol(registration.surfaceKey);
      setResearchSurfaceAdapter({ registration, token });

      return () => {
        setResearchSurfaceAdapter((current) =>
          current?.token === token ? null : current,
        );
      };
    },
    [surfaceKey],
  );
  const conversationScope = useConversationScopeControls({
    activeThread,
    apiService: agentApiService,
    currentDraftScopeKey: draftScopeKey,
    pathname: rawPathname,
    routeBrandId: analyticsRouteBrandId,
    searchParams: new URLSearchParams(searchParamsString),
  });
  const effectiveShellContextLabel =
    productSurfaceAdapter?.contextLabel ??
    effectiveSurfaceAdapter?.contextLabel ??
    shellContextLabel;
  const composerContextLabel = productSurfaceAdapter
    ? effectiveShellContextLabel
    : `${conversationScope.contextLabel} · ${effectiveShellContextLabel}`;
  // use-effect-audit: ignore syncs the thread's brand context to the API, aborting on cleanup
  useEffect(() => {
    if (
      !activeThreadIdForScope ||
      activeThreadContextVersion === undefined ||
      !targetSyncBrandId ||
      !surfaceScopeKey
    ) {
      return;
    }

    const abortController = new AbortController();
    agentApiService
      .updateThreadContext(
        activeThreadIdForScope,
        {
          brandId: targetSyncBrandId,
          expectedContextVersion: activeThreadContextVersion,
        },
        abortController.signal,
      )
      .then((thread) => {
        if (abortController.signal.aborted) {
          return;
        }
        updateThread(activeThreadIdForScope, {
          brandId: thread.brandId,
          contextVersion: thread.contextVersion,
        });
        captureWorkspaceShellScopeCorrection('success');
      })
      .catch(() => {
        if (!abortController.signal.aborted) {
          captureWorkspaceShellScopeCorrection('failure');
          captureWorkspaceShellError('scope', 'scope_sync_failed');
        }
      });

    return () => abortController.abort();
  }, [
    activeThreadContextVersion,
    activeThreadIdForScope,
    agentApiService,
    surfaceScopeKey,
    targetSyncBrandId,
    updateThread,
  ]);

  useLayoutEffect(() => {
    if (!isUnthreadedConversation) {
      return;
    }

    const { resetActiveConversationState, setActiveThread } =
      useAgentChatStore.getState();
    setActiveThread(null);
    resetActiveConversationState();
  }, [isUnthreadedConversation]);

  // use-effect-audit: ignore redirects the route in the router
  useEffect(() => {
    if (isCanonical) {
      return;
    }

    const canonicalHref = appendSearchParamsToHref(
      rawPathname,
      new URLSearchParams(canonicalSearchParamsString),
    );
    if (restorationFailure) {
      captureWorkspaceShellRestorationFailure(restorationFailure);
      captureWorkspaceShellError('restoration', 'restoration_failed');
    }
    replace(
      restorationFailure === 'invalid_thread'
        ? safeFallbackHref
        : canonicalHref,
    );
  }, [
    canonicalSearchParamsString,
    isCanonical,
    rawPathname,
    replace,
    restorationFailure,
    safeFallbackHref,
  ]);

  useEffect(() => {
    const hasScopeChanged = previousRouteScopeRef.current !== routeScope;
    if (hasScopeChanged) {
      retainedThreadIdRef.current = null;
      const { resetActiveConversationState, setActiveThread } =
        useAgentChatStore.getState();
      setActiveThread(null);
      resetActiveConversationState();
    }
    previousRouteScopeRef.current = routeScope;

    if (threadId) {
      retainedThreadIdRef.current = threadId;
      return;
    }
    if (isUnthreadedConversation) {
      retainedThreadIdRef.current = null;
    }
  }, [isUnthreadedConversation, routeScope, threadId]);

  // Thread identity is never written to the URL. `/agent/:id` owns it in the
  // path; every other surface follows the agent store, so the conversation
  // survives navigation without leaking `?thread=` onto SaaS routes.

  // use-effect-audit: ignore reports shell transitions to analytics and restores focus
  useEffect(() => {
    const previousState = previousStateRef.current;
    const previousPathname = previousPathnameRef.current;
    const transition = resolveWorkspaceShellTransition({
      normalizedPathname,
      pendingTransition: pendingTransitionRef.current,
      previousPathname,
      previousState,
      state,
    });

    captureWorkspaceShellTransition({
      fromState: previousState ?? state,
      toState: state,
      transition,
    });
    previousPathnameRef.current = normalizedPathname;
    previousStateRef.current = state;
    pendingTransitionRef.current = null;

    const overlayTelemetry = resolveOverlayTelemetryUpdate({
      currentTelemetryClass: activeOverlayTelemetryClassRef.current,
      isOverlayCompleted: overlayCompletedRef.current,
      overlayTelemetryClass: overlayRegistration?.telemetryClass ?? null,
      previousState,
      state,
    });
    if (overlayTelemetry.abandonedTelemetryClass) {
      captureWorkspaceShellOverlayAbandonment(
        overlayTelemetry.abandonedTelemetryClass,
      );
    }
    activeOverlayTelemetryClassRef.current =
      overlayTelemetry.nextTelemetryClass;
    overlayCompletedRef.current = overlayTelemetry.nextCompleted;

    if (state === 'overlay') {
      return;
    }

    isOwnedOverlayEntryRef.current = false;
    if (
      shouldRestorePrimaryFocus({
        hasOverlayReturnFocus: hasOverlayReturnFocusRef.current,
        previousState,
        state,
      })
    ) {
      primaryRegionRef.current?.focus({ preventScroll: true });
    }
    hasOverlayReturnFocusRef.current = false;
  }, [normalizedPathname, overlayRegistration, state]);

  const { openFullConversation } = useAgentFullPage({
    activeHref,
    destinationThreadId: effectiveThreadId ?? activeThreadId,
    pendingTransitionRef,
    push,
  });

  // Chat is the conversation on product routes; `/agent/*` is the
  // conversation itself, so the panel does not offer it there.
  const isAgentDockHost =
    Boolean(agentDock) && isAgentDockRoute(normalizedPathname);
  // The split pages list threads and take attached records without the dock.
  const isConversationHost =
    isAgentDockHost || (Boolean(agentDock) && isAgentOutputSurface);
  // The editor sends its conversation with Run. Keep each saved workflow
  // on its own conversation, scoped by the organization and brand in the URL.
  const workflowThreadKey =
    surfaceKey === 'automation-workflows-editor' &&
    !normalizedPathname.endsWith('/new')
      ? `workflow:${rawPathname}`
      : null;
  const { isLoading: isThreadListLoading } = useAgentThreadDirectory();
  const dockThreads = useAgentDockThreads(
    agentApiService,
    isConversationHost,
    !isAgentRoute,
    productSurfaceAdapter?.threadKey ?? workflowThreadKey,
  );
  const openAgentDock = agentDock?.open;

  // A creative tool opened from the conversation takes the panel's Details tab.
  const { close: closeCreativeTool, project: creativeProject } =
    useCreativeToolPanel();
  const setPanelTool = sidePanel?.setTool;
  // use-effect-audit: ignore hands the creative tool in the URL to the side panel
  useEffect(() => {
    if (!creativeProject || !setPanelTool) {
      return;
    }
    const { projectId, tool } = creativeProject;
    setPanelTool({
      key: `${tool}:${projectId}`,
      label: translateApp(`${tool}.label`),
      onClose: closeCreativeTool,
    });
    return () => setPanelTool(null);
  }, [closeCreativeTool, creativeProject, setPanelTool, translateApp]);

  const { hasOpenedAgentDock } = useAgentDockBridge({
    agentDock,
    draftScopeKey,
    isAgentDockHost,
    isConversationHost,
    loadConversationDockPanel,
    state,
  });

  const launchWorkspaceOverlay = useCallback(
    (overlayRequest: WorkspaceShellOverlayRequest): boolean => {
      const launch = resolveWorkspaceOverlayLaunch({
        currentHref,
        invocation: 'user',
        overlay: overlayRequest,
      });
      if (launch.history === 'none') {
        return false;
      }

      pendingTransitionRef.current = 'overlay_open';
      overlayReturnFocusRef.current =
        document.activeElement instanceof HTMLElement
          ? document.activeElement
          : null;
      hasOverlayReturnFocusRef.current = Boolean(overlayReturnFocusRef.current);
      if (launch.history === 'replace') {
        replace(launch.href);
        return true;
      }

      isOwnedOverlayEntryRef.current = true;
      push(launch.href);
      return true;
    },
    [currentHref, push, replace],
  );

  const handleOpenWorkflowPicker = useCallback(
    (): boolean =>
      launchWorkspaceOverlay({
        key: 'workflow-picker',
        parameters: {},
      }),
    [launchWorkspaceOverlay],
  );

  const handleComposerAction = useCallback(
    (
      invocation: ConversationComposerActionInvocation,
    ): ConversationComposerDispatchResult => {
      const resolvedAction = resolveTrustedComposerAction({
        invocation,
        isConsequentiallyBlocked: conversationScope.isConsequentiallyBlocked,
        trustedAction:
          getConversationComposerAction(invocation.action.name) ?? undefined,
      });
      if (!resolvedAction.ok) {
        return resolvedAction.result;
      }

      const trustedAction = resolvedAction.action;
      if (
        trustedAction.requiredScope === 'brand' &&
        !brandSlug?.trim() &&
        !selectedBrand?.slug?.trim()
      ) {
        return {
          message:
            'Choose a brand before opening this action. Your draft is unchanged.',
          status: 'unauthorized',
        };
      }

      const overlayResult = resolveNamedComposerOverlay({
        actionName: trustedAction.name,
        openLibraryPicker: () =>
          launchWorkspaceOverlay({
            key: 'library-picker',
            parameters: {},
          }),
        openWorkflowPicker: handleOpenWorkflowPicker,
      });
      if (overlayResult) {
        return overlayResult;
      }

      const destination = resolveConversationComposerDestinationHref({
        activeHref,
        orgHref,
        route: trustedAction.route,
        routeBrandSlug: brandSlug,
        selectedBrandSlug: selectedBrand?.slug,
      });
      const launch = resolveWorkspaceSurfaceLaunch({
        currentHref,
        destinationHref: destination,
        threadId: effectiveThreadId ?? activeThreadId,
      });
      if (!canLaunchComposerCanvas(launch)) {
        return canvasLaunchUnavailableResult();
      }

      pendingTransitionRef.current = 'canvas_launch';
      push(launch.href);
      return canvasLaunchDispatchedResult(trustedAction);
    },
    [
      activeHref,
      activeThreadId,
      brandSlug,
      conversationScope.isConsequentiallyBlocked,
      currentHref,
      effectiveThreadId,
      handleOpenWorkflowPicker,
      launchWorkspaceOverlay,
      orgHref,
      push,
      selectedBrand?.slug,
    ],
  );

  const handleSelectLibraryReference = useCallback(
    (reference: AgentArtifactReference) => {
      if (
        (reference.kind !== 'asset' && reference.kind !== 'ingredient') ||
        reference.organizationId !== organizationId ||
        reference.brandId !== brandId
      ) {
        return;
      }

      const destinationHref = buildContextualRemixHref(
        href(APP_ROUTES.STUDIO.PLAYGROUND),
        reference,
      );
      const launch = resolveWorkspaceSurfaceLaunch({
        currentHref,
        destinationHref,
        threadId: effectiveThreadId ?? activeThreadId,
      });
      if (launch.history !== 'push' || launch.mode !== 'canvas') {
        return;
      }

      pendingTransitionRef.current = 'canvas_launch';
      overlayCompletedRef.current = true;
      replace(launch.href);
    },
    [
      activeThreadId,
      brandId,
      currentHref,
      effectiveThreadId,
      href,
      organizationId,
      replace,
    ],
  );

  const handleDismissOverlay = useCallback(() => {
    pendingTransitionRef.current = 'overlay_dismiss';
    if (isOwnedOverlayEntryRef.current) {
      back();
      return;
    }

    replace(
      removeWorkspaceShellOverlayParams(
        rawPathname,
        new URLSearchParams(searchParamsString),
      ),
    );
  }, [back, rawPathname, replace, searchParamsString]);

  // The canvas opens over the conversation, so the thread stays mounted.
  const openWorkflowCanvas = useCallback(
    (workflow: WorkflowSummary) => {
      pendingTransitionRef.current = 'canvas_launch';
      overlayCompletedRef.current = true;
      push(
        withModalParam(
          removeWorkspaceShellOverlayParams(
            rawPathname,
            new URLSearchParams(searchParamsString),
          ),
          WORKFLOW_CANVAS_MODAL_PARAM,
          workflow.id,
        ),
      );
    },
    [push, rawPathname, searchParamsString],
  );

  const openWorkflowLibrary = useCallback(() => {
    const launch = resolveWorkspaceSurfaceLaunch({
      currentHref,
      destinationHref: href(APP_ROUTES.AUTOMATION.WORKFLOWS),
      threadId: effectiveThreadId ?? activeThreadId,
    });
    if (launch.history !== 'push' || launch.mode !== 'canvas') {
      return;
    }

    pendingTransitionRef.current = 'canvas_launch';
    overlayCompletedRef.current = true;
    push(launch.href);
  }, [activeThreadId, currentHref, effectiveThreadId, href, push]);

  const handleAttachWorkflow = useCallback(
    (workflow: WorkflowSummary) => {
      seedComposer(
        `Use the deterministic workflow “${workflow.label}” (workflow ID: ${workflow.id}) for this request: `,
        effectiveThreadId ?? activeThreadId,
      );
      overlayCompletedRef.current = true;
      handleDismissOverlay();
    },
    [activeThreadId, effectiveThreadId, handleDismissOverlay, seedComposer],
  );

  // What `AgentOutputShell` renders on a split page: the same conversation
  // and thread list as the dock, hosted in the page's own columns.
  const getThreadHref = useCallback(
    (threadId: string) => orgHref(buildAgentThreadHref(threadId)),
    [orgHref],
  );
  const agentOutputHost = useMemo<AgentOutputHostValue | null>(() => {
    if (!isAgentOutputSurface) {
      return null;
    }

    return {
      agent: <ConversationDockPanel apiService={agentApiService} />,
      agentTitle: activeThread?.title?.trim() || undefined,
      onNewThread: dockThreads.startThread,
      onOpenFullPage: openFullConversation,
      threadsPanel: (
        <DirectoryThreadsPanel
          apiService={agentApiService}
          assistantHref={orgHref(APP_ROUTES.AGENT.ROOT)}
          getThreadHref={getThreadHref}
          onNewThread={dockThreads.startThread}
          threads={threads}
        />
      ),
    };
  }, [
    activeThread?.title,
    agentApiService,
    dockThreads.startThread,
    getThreadHref,
    openFullConversation,
    orgHref,
    isAgentOutputSurface,
    threads,
  ]);

  return (
    <ConversationComposerShellProvider
      artifactReferences={
        surfaceReferences ?? resolvedWorkspaceSurfaceAdapter?.artifactReferences
      }
      brandId={
        isSurfaceScopeAligned ? (bindingBrandId ?? undefined) : undefined
      }
      canReadBrandData={canReadBrandData}
      contextLabel={composerContextLabel}
      dispatchAction={handleComposerAction}
      draftScopeKey={draftScopeKey}
      isConsequentiallyBlocked={conversationScope.isConsequentiallyBlocked}
      isComposerVisible
      // A message sent from an overlay opens the dock so the reply shows.
      onSendMessage={isAgentDockHost ? openAgentDock : undefined}
      // The full-page agent composer is an in-flow footer of the conversation
      // column. Portaling it into an absolute dock clips the bar when the
      // shell height settles on reload.
      placement={isAgentRoute || isAgentOutputSurface ? 'surface' : 'dock'}
      portalTarget={composerPortalTarget}
      references={activeResearchSurfaceAdapter?.references}
      scopeControls={
        <>
          {conversationScope.scopeControls}
          {composerScopeControls}
          {effectiveSurfaceAdapter
            ? effectiveSurfaceAdapter.composerContext
            : null}
        </>
      }
      shellState={state}
    >
      <div
        className={cn(
          'relative overflow-hidden bg-background',
          WORKSPACE_SHELL_HEIGHT_CLASSES.frame,
        )}
        data-shell-state={state}
        data-workspace-surface={surfaceKey}
        data-testid="universal-workspace-shell"
      >
        <div aria-live="polite" className="sr-only" role="status">
          Workspace mode: {state}. Active surface: {surfaceKey}.
          {state === 'overlay' && overlayRegistration
            ? ` ${overlayRegistration.presentation.openAnnouncement}`
            : null}
        </div>

        <div
          className={WORKSPACE_SHELL_HEIGHT_CLASSES.regions}
          data-testid="workspace-shell-regions"
        >
          {/* The route owns the canvas. Only the conversation route overlays
              its composer here; product routes keep their composer with the
              conversation inside the inspector. */}
          <div
            className="relative flex h-full min-h-0 min-w-0 flex-col"
            inert={sidePanel?.isFullWidth}
          >
            {/* One region, always. The route owns what it renders here —
                `/agent/*` hosts the conversation in its route layout
                (AgentConversationRouteHost) so thread switches never remount
                it, every other route renders its own SaaS surface. The shell
                no longer swaps
                between a hard-wired conversation and the route's children.

                This region scrolls on its own and starts below the page
                header, so nothing pinned inside it has to clear that header:
                the height PageHeader publishes is reset to zero here. */}
            <section
              aria-label="Primary workspace canvas"
              className={cn(
                'flex min-h-0 min-w-0 flex-1 flex-col bg-background [--pinned-topbar-height:0px] focus:outline-none',
                isCanvasFixed ? 'overflow-hidden' : 'overflow-auto',
              )}
              data-testid="workspace-canvas-layout"
              ref={primaryRegionRef}
              onFocusCapture={(event) => {
                const target = event.target;
                if (
                  target instanceof HTMLElement &&
                  primaryRegionRef.current?.contains(target)
                ) {
                  contextReturnFocusRef.current = target;
                }
              }}
              tabIndex={-1}
            >
              {isCanvasFixed ? null : <ScrollFadeStrip />}
              <ResearchWorkspaceSurfaceAdapterRegistrationContext.Provider
                value={registerSurfaceAdapter}
              >
                <WorkspaceShellActionsProvider
                  openOverlay={launchWorkspaceOverlay}
                >
                  <AgentOutputHostContext value={agentOutputHost}>
                    {children}
                  </AgentOutputHostContext>
                </WorkspaceShellActionsProvider>
              </ResearchWorkspaceSurfaceAdapterRegistrationContext.Provider>
            </section>
          </div>

          {isAgentDockHost && agentDock ? (
            <AgentDock
              body={dockBody}
              composerSlotRef={setComposerPortalTarget}
              isOpen={agentDock.isOpen}
              onClose={() => sidePanel?.close()}
              // Organization and brand are switched from the shell chrome; the
              // panel only surfaces scope notices and page context.
              scopeControls={
                <>
                  {conversationScope.scopeStatus}
                  {composerScopeControls}
                  {effectiveSurfaceAdapter?.composerContext}
                </>
              }
            >
              {hasOpenedAgentDock ? (
                <ConversationDockPanel apiService={agentApiService} />
              ) : null}
            </AgentDock>
          ) : null}
          <SidePanelFrame returnFocusRef={contextReturnFocusRef}>
            <SidePanelDetails
              tool={creativeProject ? <LazyCreativeToolPanel /> : undefined}
            />
            {isAgentDockHost ? (
              <SidePanelChat
                activeThreadId={dockThreads.activeThreadId}
                body={dockBody}
                isThreadListLoading={isThreadListLoading}
                onNewThread={dockThreads.startThread}
                onOpenFullPage={openFullConversation}
                onSelectThread={dockThreads.selectThread}
                threads={dockThreads.threads}
              />
            ) : null}
            <SidePanelTabContent />
          </SidePanelFrame>
          <DesktopNotificationsBridge />
        </div>

        <WorkspaceOverlayHost
          content={
            overlay?.key === 'workflow-picker' ? (
              <WorkflowPickerOverlay
                activeBrandId={activeThread?.brandId}
                onAttachWorkflow={handleAttachWorkflow}
                onOpenLibrary={openWorkflowLibrary}
                onOpenWorkflow={openWorkflowCanvas}
              />
            ) : undefined
          }
          fallbackFocusRef={primaryRegionRef}
          isOpen={state === 'overlay'}
          onDismiss={handleDismissOverlay}
          onSelectLibraryReference={handleSelectLibraryReference}
          overlay={overlay}
          registration={overlayRegistration}
          returnFocusRef={overlayReturnFocusRef}
        />
      </div>
    </ConversationComposerShellProvider>
  );
}

export default function UniversalWorkspaceShell({
  agentApiService,
  children,
  composerScopeControls,
}: UniversalWorkspaceShellProps) {
  return (
    <AgentWorkspaceLayoutClient agentApiService={agentApiService}>
      <WorkspaceSurfaceAdapterProvider>
        <AnalyticsWorkspaceSurfaceAdapterProvider>
          <UniversalWorkspaceShellContent
            agentApiService={agentApiService}
            composerScopeControls={composerScopeControls}
          >
            {children}
          </UniversalWorkspaceShellContent>
          <LazyWorkflowCanvasModal />
        </AnalyticsWorkspaceSurfaceAdapterProvider>
      </WorkspaceSurfaceAdapterProvider>
    </AgentWorkspaceLayoutClient>
  );
}
