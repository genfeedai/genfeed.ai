'use client';

import { useBrand } from '@contexts/user/brand-context/brand-context';
import { useAgentChatStore } from '@genfeedai/agent';
import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import type { IDesktopWorkspace } from '@genfeedai/contracts/desktop';
import { Button } from '@ui/primitives/button';
import { FolderOpen, Layers, MessageSquare, Sparkles } from 'lucide-react';
import { type ReactElement, useEffect, useState } from 'react';

interface AgentBrandHubPanelProps {
  onOpenThread: (threadId: string) => void;
}

/**
 * Brand Project Hub (Claude Desktop Projects–inspired) shown on the right in
 * Studio mode before outputs are generated, and reachable via the Brand tab
 * during active generation.
 */
export function AgentBrandHubPanel({
  onOpenThread,
}: AgentBrandHubPanelProps): ReactElement {
  const { selectedBrand } = useBrand();
  const threads = useAgentChatStore((s) => s.threads);
  const [activeWorkspace, setActiveWorkspace] =
    useState<IDesktopWorkspace | null>(null);

  // use-effect-audit: ignore reads active Desktop workspace folder metadata
  useEffect(() => {
    const desktop =
      typeof window !== 'undefined'
        ? (
            window as unknown as {
              genfeedDesktop?: {
                workspace?: {
                  getState?: () => Promise<{
                    activeWorkspaceId: string | null;
                    workspaces: IDesktopWorkspace[];
                  }>;
                };
              };
            }
          ).genfeedDesktop
        : undefined;
    if (!desktop?.workspace?.getState) {
      return;
    }

    let cancelled = false;
    void desktop.workspace
      .getState()
      .then((state) => {
        if (cancelled) {
          return;
        }
        const active =
          state.workspaces.find((ws) => ws.id === state.activeWorkspaceId) ??
          null;
        setActiveWorkspace(active);
      })
      .catch(() => undefined);

    return () => {
      cancelled = true;
    };
  }, []);

  const recentThreads = threads.slice(0, 5);

  const handleOpenFolder = (): void => {
    const desktop =
      typeof window !== 'undefined'
        ? (
            window as unknown as {
              genfeedDesktop?: {
                workspace?: {
                  openFolder?: () => Promise<unknown>;
                };
              };
            }
          ).genfeedDesktop
        : undefined;
    void desktop?.workspace?.openFolder?.().catch(() => undefined);
  };

  return (
    <aside
      className="flex h-full flex-col gap-4 overflow-y-auto p-4"
      data-testid="agent-brand-hub-panel"
    >
      <div className="flex items-center justify-between">
        <span className="text-2xs font-semibold uppercase tracking-label text-muted-foreground">
          Brand Project
        </span>
        {selectedBrand ? (
          <span className="rounded border border-border bg-secondary px-2 py-0.5 font-mono text-[11px] text-foreground">
            @{selectedBrand.slug}
          </span>
        ) : null}
      </div>

      <section className="space-y-1.5 rounded-card border border-border bg-card p-3.5">
        <div className="flex items-center justify-between gap-2">
          <span className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
            <Sparkles className="size-3.5 text-primary" />
            {selectedBrand?.label ?? 'Active Brand'}
          </span>
          <span className="text-[11px] text-muted-foreground">
            Brand Kit synced
          </span>
        </div>
        <p className="text-xs leading-relaxed text-muted-foreground">
          Voice, brand memory, and connected channels are automatically attached
          to local ACP and cloud turns via the Genfeed MCP server.
        </p>
      </section>

      <section className="space-y-2 rounded-card border border-border bg-card p-3.5">
        <div className="flex items-center justify-between gap-2">
          <span className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
            <FolderOpen className="size-3.5 text-primary" />
            Local Project Folder
          </span>
          {activeWorkspace ? (
            <span className="text-[11px] font-medium text-success">
              Read / Write
            </span>
          ) : null}
        </div>
        {activeWorkspace ? (
          <p className="truncate font-mono text-[11px] text-muted-foreground">
            {activeWorkspace.path}
          </p>
        ) : (
          <p className="text-xs text-muted-foreground">
            Link a local folder in Genfeed Desktop so your ACP agent can read
            footage, edit scripts, and save renders alongside your cloud assets.
          </p>
        )}
        {typeof window !== 'undefined' &&
        (window as unknown as { genfeedDesktop?: unknown }).genfeedDesktop ? (
          <Button
            onClick={handleOpenFolder}
            size={ButtonSize.SM}
            variant={ButtonVariant.SECONDARY}
            withWrapper={false}
          >
            <FolderOpen className="size-3.5" />
            {activeWorkspace ? 'Switch folder' : 'Open project folder'}
          </Button>
        ) : null}
      </section>

      <section className="space-y-2 rounded-card border border-border bg-card p-3.5">
        <div className="flex items-center justify-between gap-2">
          <span className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
            <Layers className="size-3.5 text-primary" />
            Recent Threads
          </span>
          <span className="text-[11px] text-muted-foreground">
            {recentThreads.length}
          </span>
        </div>
        {recentThreads.length === 0 ? (
          <p className="text-xs text-muted-foreground">
            Start a prompt on the left — generated visuals, reels, and threads
            will appear here automatically.
          </p>
        ) : (
          <ul className="space-y-1">
            {recentThreads.map((thread) => (
              <li key={thread.id}>
                <button
                  className="flex w-full items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left text-xs text-foreground transition-colors hover:bg-secondary"
                  onClick={() => onOpenThread(thread.id)}
                  type="button"
                >
                  <span className="flex min-w-0 items-center gap-1.5 truncate">
                    <MessageSquare className="size-3 shrink-0 text-muted-foreground" />
                    <span className="truncate">{thread.title}</span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
    </aside>
  );
}
