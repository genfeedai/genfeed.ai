import { useBrand } from '@contexts/user/brand-context/brand-context';
import {
  getBrandEntityId,
  getBrandOrganizationId,
} from '@contexts/user/brand-context/brand-context.helpers';
import {
  AgentApiService,
  AgentApiServiceProvider,
  isRenderableThreadId,
  useAgentChatStore,
  useAgentChatStream,
} from '@genfeedai/agent';
import { resolveDefaultDesktopRuntimeKey } from '@genfeedai/agent/hooks/use-agent-runtime-selection';
import { useDesktopLocalTools } from '@genfeedai/agent/hooks/use-desktop-local-tools';
import {
  resolveDesktopCliRuntimeBlocker,
  resolveDesktopCliRuntimeKey,
  resolveWebCliRuntimeKey,
} from '@genfeedai/agent/utils/agent-runtime-options.util';
import { getGenfeedDesktopBridge } from '@genfeedai/agent/utils/desktop-bridge.util';
import {
  type DesktopCliAgentTurnHandleRef,
  runDesktopCliAgentTurn,
} from '@genfeedai/agent/utils/desktop-cli-agent-turn.util';
import { AgentThreadMode } from '@genfeedai/contracts';
import { APP_ROUTES } from '@genfeedai/contracts/constants';
import { useAuthIdentity } from '@genfeedai/hooks/auth/use-auth-identity/use-auth-identity';
import {
  getPlaywrightAuthState,
  resolveAuthToken,
} from '@helpers/auth/auth.helper';
import { useOrgUrl } from '@hooks/navigation/use-org-url';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useMemo, useRef } from 'react';
import type { AgentWorkspaceLayoutClientProps } from '@/features/agents/props/agent-workspace-layout-client.props';
import { useAgentOAuthConnect } from '@/hooks/agent/use-agent-oauth-connect';
import { ANALYTICS_EVENTS, captureAnalyticsEvent } from '@/lib/analytics';
import {
  buildAgentThreadHref,
  normalizeProtectedPathname,
} from '@/lib/navigation/operator-shell';
import {
  buildScopedThreadHref,
  extractAgentThreadIdFromPathname,
} from '@/lib/workspace-shell/conversation-scope-location';
import { AgentWorkspaceContext } from './agent-workspace-context';

const UNSET_THREAD_BASELINE = Symbol('agent-new-route-baseline');

function AgentWorkspaceLayoutClientContent({
  agentApiService: providedAgentApiService,
  children,
}: AgentWorkspaceLayoutClientProps) {
  const rawPathname = usePathname();
  const pathname = useMemo(
    () => normalizeProtectedPathname(rawPathname ?? ''),
    [rawPathname],
  );
  const { replace } = useRouter();
  const { brandId, brands, isBrandScopeResolved, organizationId } = useBrand();
  const { activeHref, orgSlug } = useOrgUrl();
  const searchParams = useSearchParams();
  const { getToken, isLoaded } = useAuthIdentity();
  const playwrightAuth = getPlaywrightAuthState();
  const activeThreadId = useAgentChatStore((s) => s.activeThreadId);
  const draftRuntimeKey = useAgentChatStore((s) => s.draftRuntimeKey);
  const threads = useAgentChatStore((s) => s.threads);
  const { isResolved: isLocalToolsResolved, tools: desktopTools } =
    useDesktopLocalTools();
  const localTurnRef: DesktopCliAgentTurnHandleRef = useRef(null);
  const lastBootstrapKeyRef = useRef<string | null>(null);
  const newRouteBaselineThreadRef = useRef<
    string | null | typeof UNSET_THREAD_BASELINE
  >(UNSET_THREAD_BASELINE);
  const pendingNavigationThreadRef = useRef<string | null>(null);
  const isJourneyRoute = pathname.startsWith(APP_ROUTES.AGENT.JOURNEY);
  const isStandardNewRoute =
    pathname === APP_ROUTES.AGENT.ROOT || pathname === APP_ROUTES.AGENT.NEW;
  const isUnthreadedRoute = isStandardNewRoute;
  const explicitPrefillPrompt = searchParams.get('prompt')?.trim() || '';
  const taskPrefillPrompt = useMemo(() => {
    if (searchParams.get('taskSource') !== 'workspace') {
      return '';
    }

    const taskId = searchParams.get('taskId')?.trim() || '';
    const taskTitle = searchParams.get('taskTitle')?.trim() || '';
    const outputType = searchParams.get('taskOutputType')?.trim() || '';
    const executionPath = searchParams.get('taskExecutionPath')?.trim() || '';

    if (!taskId && !taskTitle) {
      return '';
    }

    return [
      `Continue the workspace task "${taskTitle || taskId}".`,
      taskId ? `Task id: ${taskId}.` : '',
      outputType ? `Requested output: ${outputType}.` : '',
      executionPath ? `Execution path: ${executionPath}.` : '',
    ]
      .filter(Boolean)
      .join(' ');
  }, [searchParams]);
  const prefillPrompt = explicitPrefillPrompt || taskPrefillPrompt;
  const useManualBootstrap =
    searchParams.get('agentMode') === AgentThreadMode.MANUAL;
  const effectiveIsLoaded = isLoaded || playwrightAuth?.isLoaded === true;

  const agentApiService = useMemo(
    () =>
      providedAgentApiService ??
      new AgentApiService({
        baseUrl: process.env.NEXT_PUBLIC_API_ENDPOINT ?? '',
        getToken: async (options) => resolveAuthToken(getToken, options),
      }),
    [getToken, providedAgentApiService],
  );

  const { sendMessage } = useAgentChatStream({
    apiService: agentApiService,
  });

  const handleOAuthConnect = useAgentOAuthConnect();

  // Bootstrap the prefilled prompt only on unthreaded entry routes.
  // use-effect-audit: ignore abortable work
  useEffect(() => {
    const controller = new AbortController();
    const bootstrapKey =
      isUnthreadedRoute && !isJourneyRoute && prefillPrompt
        ? `agent:${prefillPrompt}`
        : null;

    // Leaving the unthreaded route, or clearing the prefill prompt, forgets the last bootstrap.
    if (!bootstrapKey) {
      lastBootstrapKeyRef.current = null;
    }

    if (
      !effectiveIsLoaded ||
      !isBrandScopeResolved ||
      isJourneyRoute ||
      !isUnthreadedRoute ||
      !bootstrapKey ||
      lastBootstrapKeyRef.current === bootstrapKey
    ) {
      return () => controller.abort();
    }

    const desktopBridge = getGenfeedDesktopBridge();
    if (desktopBridge && !isLocalToolsResolved) {
      return () => controller.abort();
    }
    const effectiveDraftRuntimeKey =
      draftRuntimeKey ??
      (desktopBridge ? resolveDefaultDesktopRuntimeKey(desktopTools) : null);
    const bindingParams = {
      activeThreadId: null,
      draftRuntimeKey: effectiveDraftRuntimeKey,
      hasDesktopBridge: desktopBridge !== null,
      thread: null,
    };
    const localRuntimeKey = resolveDesktopCliRuntimeKey(bindingParams);
    const webBlockedRuntimeKey = resolveWebCliRuntimeKey(bindingParams);

    if (webBlockedRuntimeKey) {
      return () => controller.abort();
    }

    if (localRuntimeKey) {
      if (!isLocalToolsResolved) {
        return () => controller.abort();
      }
      const blocker = resolveDesktopCliRuntimeBlocker(
        localRuntimeKey,
        desktopTools,
      );
      if (blocker) {
        useAgentChatStore.getState().setError(blocker);
        return () => controller.abort();
      }
      if (!desktopBridge) {
        return () => controller.abort();
      }

      lastBootstrapKeyRef.current = bootstrapKey;

      void runDesktopCliAgentTurn({
        activeTurnRef: localTurnRef,
        bridge: desktopBridge,
        content: prefillPrompt,
        options: {
          ...(brandId ? { brandId } : {}),
          forceNewThread: true,
          source: 'agent',
        },
        runtimeKey: localRuntimeKey,
      }).catch(() => undefined);

      return () => controller.abort();
    }

    lastBootstrapKeyRef.current = bootstrapKey;

    void sendMessage(prefillPrompt, {
      ...(brandId ? { brandId } : {}),
      forceNewThread: true,
      ...(useManualBootstrap ? { agentMode: AgentThreadMode.MANUAL } : {}),
      signal: controller.signal,
      source: 'agent',
    }).catch(() => undefined);

    return () => controller.abort();
  }, [
    isJourneyRoute,
    brandId,
    desktopTools,
    draftRuntimeKey,
    effectiveIsLoaded,
    isBrandScopeResolved,
    isLocalToolsResolved,
    isUnthreadedRoute,
    prefillPrompt,
    useManualBootstrap,
    sendMessage,
  ]);

  // Deep-linked /agent/:id under the wrong brand slug: once the thread is in
  // the store, replace to the brand that owns it so chrome + list match data.
  // use-effect-audit: ignore redirects the route in the router
  useEffect(() => {
    if (!orgSlug || !organizationId) {
      return;
    }

    const routeThreadId = extractAgentThreadIdFromPathname(pathname);
    if (!routeThreadId || !isRenderableThreadId(routeThreadId)) {
      return;
    }

    const thread =
      threads.find((item) => item.id === routeThreadId) ??
      (activeThreadId === routeThreadId
        ? threads.find((item) => item.id === activeThreadId)
        : undefined);

    if (!thread?.brandId) {
      return;
    }

    // Still loading / wrong org — never bounce into another tenant.
    if (thread.organizationId && thread.organizationId !== organizationId) {
      return;
    }

    if (thread.brandId === brandId) {
      return;
    }

    const ownerBrand = brands.find(
      (brand) =>
        getBrandEntityId(brand) === thread.brandId &&
        getBrandOrganizationId(brand) === organizationId,
    );

    if (!ownerBrand?.slug) {
      return;
    }

    replace(buildScopedThreadHref(orgSlug, ownerBrand.slug, routeThreadId));
  }, [
    activeThreadId,
    brandId,
    brands,
    orgSlug,
    organizationId,
    pathname,
    replace,
    threads,
  ]);

  // Auto-navigate from an unthreaded route to the created thread route. Bare
  // /agent is the master conversation: it stays put, apart from a prefilled
  // prompt, which starts a thread of its own.
  // use-effect-audit: ignore reports to analytics, an external system
  useEffect(() => {
    if (
      !isUnthreadedRoute ||
      isJourneyRoute ||
      (pathname === APP_ROUTES.AGENT.ROOT && !prefillPrompt)
    ) {
      newRouteBaselineThreadRef.current = UNSET_THREAD_BASELINE;
      pendingNavigationThreadRef.current = null;
      return;
    }

    if (newRouteBaselineThreadRef.current === UNSET_THREAD_BASELINE) {
      newRouteBaselineThreadRef.current = activeThreadId;
      return;
    }

    if (
      activeThreadId &&
      activeThreadId !== newRouteBaselineThreadRef.current &&
      pendingNavigationThreadRef.current !== activeThreadId
    ) {
      // The conversation just typed into stays the full-width one; it does
      // not become a thread beside the master.
      const nextRoute = activeHref(
        buildAgentThreadHref(activeThreadId, { isFull: true }),
      );
      newRouteBaselineThreadRef.current = activeThreadId;
      pendingNavigationThreadRef.current = activeThreadId;
      captureAnalyticsEvent(ANALYTICS_EVENTS.AGENT_THREAD_CREATED, {
        agentType: 'standard',
      });
      replace(nextRoute);
    }
  }, [
    activeThreadId,
    isJourneyRoute,
    isUnthreadedRoute,
    activeHref,
    pathname,
    prefillPrompt,
    replace,
  ]);

  const contextValue = useMemo(
    () => ({
      agentApiService,
      handleOAuthConnect,
      isLoaded: effectiveIsLoaded,
    }),
    [agentApiService, effectiveIsLoaded, handleOAuthConnect],
  );

  return (
    <AgentApiServiceProvider service={agentApiService}>
      <AgentWorkspaceContext.Provider value={contextValue}>
        {children}
      </AgentWorkspaceContext.Provider>
    </AgentApiServiceProvider>
  );
}

export function AgentWorkspaceLayoutClient({
  agentApiService,
  children,
}: AgentWorkspaceLayoutClientProps) {
  return (
    <Suspense fallback={null}>
      <AgentWorkspaceLayoutClientContent agentApiService={agentApiService}>
        {children}
      </AgentWorkspaceLayoutClientContent>
    </Suspense>
  );
}
