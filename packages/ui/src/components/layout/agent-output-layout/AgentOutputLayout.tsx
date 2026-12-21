'use client';

import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import { cn } from '@genfeedai/helpers/formatting/cn/cn.util';
import type { AgentOutputLayoutProps } from '@genfeedai/props/ui/agent-output-shell.props';
import {
  AGENT_OUTPUT_SPLIT_STORAGE_KEY,
  AGENT_PANE_HEADER_CLASS_NAME as HEADER_CLASS_NAME,
} from '@ui/layout/agent-output-layout/agent-pane.constant';
import { OutputPaneHeaderContext } from '@ui/layout/agent-output-layout/output-pane-header.context';
import ViewMenu from '@ui/navigation/view-menu/ViewMenu';
import { Button } from '@ui/primitives/button';
import { Maximize2, Minimize2 } from 'lucide-react';
import {
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react';

type MobileView = 'agent' | 'output';

// A page output that renders `[data-output-empty]` (a creative app's "no
// projects yet") has nothing to show: while that view is the active one the
// agent takes the whole page. Pure CSS, so there is no state to keep in step,
// and Context or Threads still open in the output pane. Written out in full so
// Tailwind sees each class.
const OUTPUT_EMPTY_GRID =
  'xl:has-[[data-state=active]_[data-output-empty]]:grid-cols-[minmax(0,1fr)]';
const OUTPUT_EMPTY_OUTPUT_PANE =
  'has-[[data-state=active]_[data-output-empty]]:hidden';
const OUTPUT_EMPTY_AGENT_PANE =
  'xl:group-has-[[data-state=active]_[data-output-empty]]/panes:border-r-0 max-xl:group-has-[[data-state=active]_[data-output-empty]]/panes:flex';
const OUTPUT_EMPTY_DIVIDER =
  'xl:group-has-[[data-state=active]_[data-output-empty]]/panes:hidden';
const OUTPUT_EMPTY_VIEW_SWITCH =
  'group-has-[[data-state=active]_[data-output-empty]]/panes:hidden';

// A pane title marked `data-pane-title` gives way to the Agent / Output switch
// below `xl`, where the switch names the pane.
const PANE_TITLE_HIDDEN_BELOW_XL = 'max-xl:[&_[data-pane-title]]:hidden';

// Below `xl` with no output to switch to, a header whose only content is its
// title has nothing left to show, so the empty strip goes away.
const TITLE_ONLY_HEADER_HIDDEN_BELOW_XL =
  'max-xl:group-has-[[data-state=active]_[data-output-empty]]/panes:has-[[data-pane-title]:only-child]:hidden';

// A full-height layout runs up behind the shell's clear top bar. Each pane
// starts below it, except the output beside the agent: that is a column of its
// own, so its header row sits in the bar's line and clears the panel toggles.
const TOPBAR_CLEARANCE = 'md:pt-[var(--shell-page-clearance,0px)]';
const OUTPUT_PANE_OWN_HEADER =
  'xl:pt-0 xl:[--shell-panel-controls-width:7.5rem]';

// The agent pane's share of the two-pane width when the divider is draggable.
const AGENT_SHARE_DEFAULT = 0.5;
const AGENT_SHARE_MIN = 0.3;
const AGENT_SHARE_MAX = 0.7;
const AGENT_SHARE_STEP = 0.02;
const AGENT_SHARE_STEP_LARGE = 0.05;

function clampAgentShare(share: number): number {
  return Math.min(AGENT_SHARE_MAX, Math.max(AGENT_SHARE_MIN, share));
}

function readStoredAgentShare(storageKey: string): number {
  try {
    const stored = Number(window.localStorage.getItem(storageKey));
    return Number.isFinite(stored) && stored > 0
      ? clampAgentShare(stored)
      : AGENT_SHARE_DEFAULT;
  } catch {
    return AGENT_SHARE_DEFAULT;
  }
}

function storeAgentShare(storageKey: string, share: number): void {
  try {
    window.localStorage.setItem(storageKey, share.toFixed(3));
  } catch {
    // Storage blocked (private window): the split still works for the visit.
  }
}

/**
 * The agent on the left and the page output on the right, half the page each
 * until the operator drags the divider; the split is remembered and shared by
 * every app that uses this layout. Both panes stay mounted at every width so a draft or a
 * running stream survives a tab or a mobile switch; below `xl` an Agent /
 * Output switch shows one at a time.
 *
 * Whenever any pane has a header, every pane has one at the same fixed height,
 * so the divider lines between the panes always meet.
 *
 * Pure layout: the conversation, the tabs' content and their labels all come
 * in as props, so any app and any agent can sit in it.
 */
export default function AgentOutputLayout({
  activeTabId,
  agent,
  agentHeader,
  className,
  headerActions,
  isFullHeight = false,
  isOutputExpandable = false,
  isOutputExpanded: controlledExpanded,
  labels,
  narrowView,
  outputPaneRef,
  preview,
  resizeStorageKey = AGENT_OUTPUT_SPLIT_STORAGE_KEY,
  tabs,
}: AgentOutputLayoutProps) {
  const [ownMobileView, setMobileView] = useState<MobileView>('agent');
  // A page that drives the panes from its own control (the top bar's panel
  // icon) picks the pane shown below `xl`, so the layout draws no switch.
  const mobileView = narrowView ?? ownMobileView;
  const hasViewSwitch = narrowView === undefined;
  const paneTitleClass = hasViewSwitch ? PANE_TITLE_HIDDEN_BELOW_XL : undefined;
  const [isOutputExpanded, setIsOutputExpanded] = useState(false);
  const [agentShare, setAgentShare] = useState(AGENT_SHARE_DEFAULT);
  const [headerSlot, setHeaderSlot] = useState<HTMLElement | null>(null);
  const [isResizing, setIsResizing] = useState(false);
  const panesRef = useRef<HTMLDivElement>(null);
  // A page that owns the expanded state may expand from its own control with
  // no icon in the output header.
  const isAgentHidden =
    controlledExpanded ?? (isOutputExpandable && isOutputExpanded);
  const isResizable = !isAgentHidden;

  // The stored split is read after mount: the server render has no storage.
  // use-effect-audit: ignore reads browser storage after mount so server and client markup match
  useEffect(() => {
    setAgentShare(readStoredAgentShare(resizeStorageKey));
  }, [resizeStorageKey]);

  const commitAgentShare = useCallback(
    (share: number) => {
      const next = clampAgentShare(share);
      setAgentShare(next);
      storeAgentShare(resizeStorageKey, next);
    },
    [resizeStorageKey],
  );

  const shareAtPointer = useCallback((clientX: number): number | null => {
    const bounds = panesRef.current?.getBoundingClientRect();
    if (!bounds || bounds.width === 0) {
      return null;
    }
    return clampAgentShare((clientX - bounds.left) / bounds.width);
  }, []);

  const handleDividerPointerDown = useCallback(
    (event: ReactPointerEvent<HTMLButtonElement>) => {
      if (event.button !== 0) {
        return;
      }
      event.preventDefault();
      event.currentTarget.setPointerCapture(event.pointerId);
      setIsResizing(true);
    },
    [],
  );

  const handleDividerPointerMove = useCallback(
    (event: ReactPointerEvent<HTMLButtonElement>) => {
      if (!isResizing) {
        return;
      }
      const share = shareAtPointer(event.clientX);
      if (share !== null) {
        setAgentShare(share);
      }
    },
    [isResizing, shareAtPointer],
  );

  const handleDividerPointerUp = useCallback(
    (event: ReactPointerEvent<HTMLButtonElement>) => {
      if (!isResizing) {
        return;
      }
      setIsResizing(false);
      if (event.currentTarget.hasPointerCapture(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId);
      }
      commitAgentShare(shareAtPointer(event.clientX) ?? agentShare);
    },
    [agentShare, commitAgentShare, isResizing, shareAtPointer],
  );

  const handleDividerKeyDown = useCallback(
    (event: ReactKeyboardEvent<HTMLButtonElement>) => {
      const step = event.shiftKey ? AGENT_SHARE_STEP_LARGE : AGENT_SHARE_STEP;
      if (event.key === 'ArrowLeft') {
        event.preventDefault();
        commitAgentShare(agentShare - step);
      } else if (event.key === 'ArrowRight') {
        event.preventDefault();
        commitAgentShare(agentShare + step);
      } else if (event.key === 'Home') {
        event.preventDefault();
        commitAgentShare(AGENT_SHARE_DEFAULT);
      }
    },
    [agentShare, commitAgentShare],
  );

  const paneShareStyle = isResizable
    ? ({
        '--agent-pane-share': `${agentShare}fr`,
        '--output-pane-share': `${1 - agentShare}fr`,
      } as CSSProperties)
    : undefined;
  // Below `xl` one pane shows at a time. The switch lives in that pane's
  // header, in place of its title, so there is one bar, not a row above it.
  const viewSwitch = hasViewSwitch ? (
    <div className={cn('xl:hidden', OUTPUT_EMPTY_VIEW_SWITCH)}>
      <ViewMenu
        activeView={mobileView}
        onChange={setMobileView}
        options={[
          { icon: null, label: labels.agent, type: 'agent' },
          { icon: null, label: labels.output, type: 'output' },
        ]}
        trigger="label"
      />
    </div>
  ) : null;
  const hasHeaders =
    agentHeader !== undefined ||
    Boolean(headerActions) ||
    isOutputExpandable ||
    preview !== undefined;

  return (
    <div
      className={cn(
        'flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-background',
        className,
      )}
      data-full-height={isFullHeight ? 'true' : undefined}
      data-mobile-view={mobileView}
      data-testid="agent-output-layout"
    >
      {hasHeaders || !hasViewSwitch ? null : (
        // A bare conversation has no pane header to hold the switch, so below
        // `xl` it keeps a row of its own.
        <div className="shrink-0 border-b border-border px-3 py-2 xl:hidden">
          {viewSwitch}
        </div>
      )}
      <div
        className={cn(
          'group/panes grid min-h-0 flex-1 grid-cols-1',
          OUTPUT_EMPTY_GRID,
          isAgentHidden && 'xl:grid-cols-[minmax(0,1fr)]',
          !isAgentHidden &&
            // A draggable divider sets the two shares; otherwise half each.
            'xl:grid-cols-[minmax(0,var(--agent-pane-share,1fr))_minmax(0,var(--output-pane-share,1fr))]',
          // The preview docks as a third column only where all three fit; the
          // agent and the output keep their split beside it.
          preview &&
            (isAgentHidden
              ? '2xl:grid-cols-[minmax(0,1fr)_minmax(22rem,30rem)]'
              : '2xl:grid-cols-[minmax(0,var(--agent-pane-share,1fr))_minmax(0,var(--output-pane-share,1fr))_minmax(22rem,0.9fr)]'),
          isResizing && 'cursor-col-resize select-none',
        )}
        data-resizing={isResizing ? 'true' : undefined}
        ref={panesRef}
        style={paneShareStyle}
      >
        <section
          aria-label={labels.agent}
          className={cn(
            'relative flex min-h-0 min-w-0 flex-col border-border',
            'xl:border-r',
            isFullHeight && TOPBAR_CLEARANCE,
            OUTPUT_EMPTY_AGENT_PANE,
            mobileView === 'output' && 'max-xl:hidden',
            isAgentHidden && 'xl:hidden',
          )}
          data-testid="agent-output-agent-pane"
        >
          {hasHeaders ? (
            <header
              className={cn(
                HEADER_CLASS_NAME,
                paneTitleClass,
                hasViewSwitch && TITLE_ONLY_HEADER_HIDDEN_BELOW_XL,
              )}
            >
              {viewSwitch}
              <div className="flex min-w-0 flex-1 items-center gap-2">
                {agentHeader}
              </div>
            </header>
          ) : null}
          <div className="flex min-h-0 flex-1 flex-col">{agent}</div>
          {isResizable ? (
            // Sits on the pane border: drag it, use the arrow keys, or
            // double-click it to go back to half and half.
            <Button
              aria-orientation="vertical"
              aria-valuemax={Math.round(AGENT_SHARE_MAX * 100)}
              aria-valuemin={Math.round(AGENT_SHARE_MIN * 100)}
              aria-valuenow={Math.round(agentShare * 100)}
              ariaLabel={labels.resizePanes}
              className={cn(
                'group/divider absolute inset-y-0 -right-1.5 z-30 hidden w-3 cursor-col-resize touch-none outline-none xl:block',
                OUTPUT_EMPTY_DIVIDER,
              )}
              data-testid="agent-output-divider"
              onDoubleClick={() => commitAgentShare(AGENT_SHARE_DEFAULT)}
              onKeyDown={handleDividerKeyDown}
              onPointerCancel={handleDividerPointerUp}
              onPointerDown={handleDividerPointerDown}
              onPointerMove={handleDividerPointerMove}
              onPointerUp={handleDividerPointerUp}
              role="separator"
              variant={ButtonVariant.UNSTYLED}
              withWrapper={false}
            >
              <span
                aria-hidden="true"
                className={cn(
                  'absolute inset-y-0 left-1/2 w-0.5 -translate-x-1/2 transition-colors',
                  isResizing
                    ? 'bg-primary/60'
                    : 'bg-transparent group-hover/divider:bg-primary/40 group-focus-visible/divider:bg-primary/60',
                )}
              />
            </Button>
          ) : null}
        </section>

        <section
          aria-label={labels.output}
          className={cn(
            'flex min-h-0 min-w-0 flex-col',
            OUTPUT_EMPTY_OUTPUT_PANE,
            isFullHeight && TOPBAR_CLEARANCE,
            isFullHeight && !isAgentHidden && OUTPUT_PANE_OWN_HEADER,
            mobileView === 'agent' && 'max-xl:hidden',
          )}
          data-testid="agent-output-output-pane"
          ref={outputPaneRef}
        >
          {hasHeaders ? (
            <header
              className={cn(HEADER_CLASS_NAME, paneTitleClass, 'justify-end')}
            >
              {viewSwitch}
              {headerActions}
              <div
                className="flex min-w-0 flex-1 items-center gap-2 empty:hidden"
                data-testid="agent-output-header-slot"
                ref={setHeaderSlot}
              />
              {isOutputExpandable ? (
                <Button
                  ariaLabel={
                    isOutputExpanded
                      ? labels.collapseOutput
                      : labels.expandOutput
                  }
                  className="max-xl:hidden"
                  data-testid="agent-output-expand-output"
                  icon={
                    isOutputExpanded ? (
                      <Minimize2 className="size-4" />
                    ) : (
                      <Maximize2 className="size-4" />
                    )
                  }
                  onClick={() => setIsOutputExpanded(!isOutputExpanded)}
                  size={ButtonSize.SM}
                  tooltip={
                    isOutputExpanded
                      ? labels.collapseOutput
                      : labels.expandOutput
                  }
                  variant={ButtonVariant.GHOST}
                  withWrapper={false}
                />
              ) : null}
            </header>
          ) : null}
          {/* Every tab stays mounted: the page output keeps its scroll and
              unsaved edits while Threads or Context is showing. */}
          {tabs.map((tab) => (
            <div
              aria-label={tab.label}
              className="min-h-0 flex-1 flex-col overflow-y-auto data-[state=active]:flex data-[state=inactive]:hidden"
              data-state={tab.id === activeTabId ? 'active' : 'inactive'}
              hidden={tab.id !== activeTabId}
              key={tab.id}
              role="tabpanel"
            >
              <OutputPaneHeaderContext.Provider
                value={
                  hasHeaders && tab.id === activeTabId
                    ? { slot: headerSlot }
                    : null
                }
              >
                {tab.content}
              </OutputPaneHeaderContext.Provider>
            </div>
          ))}
        </section>

        {preview ? (
          <section
            aria-label={preview.label}
            className="flex min-h-0 min-w-0 flex-col border-border max-2xl:hidden 2xl:border-l"
            data-testid="agent-output-preview-pane"
          >
            <header className={HEADER_CLASS_NAME}>
              <span className="min-w-0 flex-1 truncate text-sm font-medium text-foreground">
                {preview.label}
              </span>
            </header>
            <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
              {preview.content}
            </div>
          </section>
        ) : null}
      </div>
    </div>
  );
}
