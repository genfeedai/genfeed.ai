'use client';

import { useBrand } from '@contexts/user/brand-context/brand-context';
import { useAgentChatStore } from '@genfeedai/agent';
import {
  ButtonSize,
  ButtonVariant,
  CardGap,
  CardPadding,
} from '@genfeedai/contracts';
import type { IDesktopWorkspace } from '@genfeedai/contracts/desktop';
import Card from '@ui/card/Card';
import { Alert, AlertDescription } from '@ui/primitives/alert';
import { Badge } from '@ui/primitives/badge';
import { Button } from '@ui/primitives/button';
import { FolderOpen, Layers, MessageSquare, Sparkles } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { type ReactElement, useState, useSyncExternalStore } from 'react';
import type {
  AgentBrandHubPanelProps,
  DesktopWorkspaceBridge,
} from '@/features/agents/props/agent-brand-hub-panel.props';

function getDesktopWorkspaceBridge(): DesktopWorkspaceBridge | undefined {
  if (typeof window === 'undefined') {
    return undefined;
  }
  return (window as unknown as { genfeedDesktop?: DesktopWorkspaceBridge })
    .genfeedDesktop;
}

const workspaceListeners = new Set<() => void>();
let activeWorkspaceSnapshot: IDesktopWorkspace | null = null;
let hasLoadedWorkspace = false;
let workspaceLoadInFlight = false;

function notifyWorkspaceListeners(): void {
  for (const listener of workspaceListeners) {
    listener();
  }
}

function refreshDesktopWorkspace(): void {
  const getState = getDesktopWorkspaceBridge()?.workspace?.getState;
  if (!getState || workspaceLoadInFlight) {
    return;
  }

  workspaceLoadInFlight = true;
  void getState()
    .then((state) => {
      hasLoadedWorkspace = true;
      const next =
        state.workspaces.find((ws) => ws.id === state.activeWorkspaceId) ??
        null;
      if (
        next?.id !== activeWorkspaceSnapshot?.id ||
        next?.path !== activeWorkspaceSnapshot?.path
      ) {
        activeWorkspaceSnapshot = next;
        notifyWorkspaceListeners();
      }
    })
    .catch(() => undefined)
    .finally(() => {
      workspaceLoadInFlight = false;
    });
}

function subscribeDesktopWorkspace(listener: () => void): () => void {
  workspaceListeners.add(listener);
  if (!hasLoadedWorkspace) {
    refreshDesktopWorkspace();
  }
  return () => {
    workspaceListeners.delete(listener);
  };
}

function getDesktopWorkspaceSnapshot(): IDesktopWorkspace | null {
  return activeWorkspaceSnapshot;
}

function getServerDesktopWorkspaceSnapshot(): IDesktopWorkspace | null {
  return null;
}

/**
 * Brand Project Hub (Claude Desktop Projects–inspired) shown on the right in
 * Studio mode before outputs are generated, and reachable via the Brand tab
 * during active generation.
 */
export function AgentBrandHubPanel({
  onOpenThread,
}: AgentBrandHubPanelProps): ReactElement {
  const translate = useTranslations('agent.brandHub');
  const { brandId, organizationId, selectedBrand } = useBrand();
  const threads = useAgentChatStore((s) => s.threads);
  const [folderError, setFolderError] = useState<string | null>(null);
  const activeWorkspace = useSyncExternalStore(
    subscribeDesktopWorkspace,
    getDesktopWorkspaceSnapshot,
    getServerDesktopWorkspaceSnapshot,
  );

  const recentThreads = threads.slice(0, 5);
  const hasDesktopBridge = getDesktopWorkspaceBridge() !== undefined;

  const handleOpenFolder = (): void => {
    setFolderError(null);
    const openFolder = getDesktopWorkspaceBridge()?.workspace?.openFolder;
    if (!openFolder) {
      return;
    }
    void openFolder({
      brandId: brandId || null,
      organizationId: organizationId || null,
    })
      .then(() => {
        hasLoadedWorkspace = false;
        refreshDesktopWorkspace();
      })
      .catch((error: unknown) => {
        setFolderError(
          error instanceof Error ? error.message : translate('openFolder'),
        );
      });
  };

  return (
    <aside
      className="flex h-full flex-col gap-4 overflow-y-auto p-4"
      data-testid="agent-brand-hub-panel"
    >
      <div className="flex items-center justify-between">
        <span className="text-2xs font-semibold uppercase tracking-label text-muted-foreground">
          {translate('title')}
        </span>
        {selectedBrand ? (
          <Badge isMono variant="secondary">
            @{selectedBrand.slug}
          </Badge>
        ) : null}
      </div>

      <Card as="section" gap={CardGap.SM} padding={CardPadding.SM}>
        <div className="flex items-center justify-between gap-2">
          <span className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
            <Sparkles className="size-3.5 text-primary" />
            {selectedBrand?.label ?? translate('activeBrandFallback')}
          </span>
          <span className="text-2xs text-muted-foreground">
            {translate('brandKitSynced')}
          </span>
        </div>
        <p className="text-xs leading-relaxed text-muted-foreground">
          {translate('brandKitDescription')}
        </p>
      </Card>

      <Card as="section" gap={CardGap.SM} padding={CardPadding.SM}>
        <div className="flex items-center justify-between gap-2">
          <span className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
            <FolderOpen className="size-3.5 text-primary" />
            {translate('localFolderTitle')}
          </span>
          {activeWorkspace ? (
            <span className="text-2xs font-medium text-success">
              {translate('readWrite')}
            </span>
          ) : null}
        </div>
        {activeWorkspace ? (
          <p className="truncate font-mono text-2xs text-muted-foreground">
            {activeWorkspace.path}
          </p>
        ) : (
          <p className="text-xs text-muted-foreground">
            {translate('localFolderDescription')}
          </p>
        )}
        {hasDesktopBridge ? (
          <Button
            onClick={handleOpenFolder}
            size={ButtonSize.SM}
            variant={ButtonVariant.SECONDARY}
            withWrapper={false}
          >
            <FolderOpen className="size-3.5" />
            {activeWorkspace
              ? translate('switchFolder')
              : translate('openFolder')}
          </Button>
        ) : null}
        {folderError ? (
          <Alert size="sm" variant="destructive">
            <AlertDescription>{folderError}</AlertDescription>
          </Alert>
        ) : null}
      </Card>

      <Card as="section" gap={CardGap.SM} padding={CardPadding.SM}>
        <div className="flex items-center justify-between gap-2">
          <span className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
            <Layers className="size-3.5 text-primary" />
            {translate('recentThreads')}
          </span>
          <span className="text-2xs text-muted-foreground">
            {recentThreads.length}
          </span>
        </div>
        {recentThreads.length === 0 ? (
          <p className="text-xs text-muted-foreground">
            {translate('emptyThreads')}
          </p>
        ) : (
          <ul className="space-y-1">
            {recentThreads.map((thread) => (
              <li key={thread.id}>
                <Button
                  className="w-full justify-start"
                  onClick={() => onOpenThread(thread.id)}
                  size={ButtonSize.SM}
                  variant={ButtonVariant.GHOST}
                  withWrapper={false}
                >
                  <MessageSquare className="size-3.5 shrink-0 text-muted-foreground" />
                  <span className="truncate">{thread.title}</span>
                </Button>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </aside>
  );
}
