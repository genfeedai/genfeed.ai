'use client';

import AppPageIntlProvider from '@app-i18n/AppPageIntlProvider';
import messages from '@app-i18n/page-scopes/studio';
import {
  ContextSidebarProvider,
  useContextSidebar,
} from '@contexts/ui/context-sidebar-context';
import { AgentOutputHostContext } from '@genfeedai/contexts/ui/agent-output-host-context';
import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import { getCreativeToolPath } from '@genfeedai/contracts/constants';
import { useOrgUrl } from '@hooks/navigation/use-org-url';
import { ErrorBoundary } from '@ui/display/error-boundary/ErrorBoundary';
import { Button } from '@ui/primitives/button';
import { PageHeaderSlotContext } from '@ui/primitives/page-header-slot.context';
import { SHELL_PANEL_HEADER_CLASS } from '@ui-constants/shell-chrome.constant';
import { ExternalLink, PanelRight, X } from 'lucide-react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import type { ReactElement } from 'react';
import { useOutputContextOpen } from '@/components/workspace-shell/use-output-context-open';
import { WorkspaceContextSidebarRail } from '@/components/workspace-shell/WorkspaceContextSidebar';
import { useModalHeaderSlot } from '@/features/settings/modal/SettingsModalFrame';
import type { CreativeToolProps } from './creative-tool-panel.props';
import { useCreativeToolPanel } from './use-creative-tool-panel';

const ClipperWorkspace = dynamic(
  () =>
    import('@app/(protected)/[orgSlug]/[brandSlug]/clipper/ClipperWorkspace'),
  { ssr: false },
);
const EditorDetailSurface = dynamic(
  () =>
    import(
      '@app/(protected)/[orgSlug]/[brandSlug]/editor/[id]/editor-detail-surface'
    ),
  { ssr: false },
);
const MotionProjectView = dynamic(
  () =>
    import(
      '@app/(protected)/[orgSlug]/[brandSlug]/motion/components/MotionProjectView'
    ),
  { ssr: false },
);

function CreativeToolSurface({
  close,
  open,
  project: { projectId, tool },
}: CreativeToolProps): ReactElement {
  switch (tool) {
    case 'clipper':
      return <ClipperWorkspace projectId={projectId} />;
    case 'editor':
      return (
        <EditorDetailSurface
          onLeave={close}
          onOpenProject={(nextId) => open('editor', nextId)}
          projectId={projectId}
        />
      );
    case 'motion':
      return <MotionProjectView projectId={projectId} />;
  }
}

function CreativeToolFrame({
  close,
  open,
  project,
}: CreativeToolProps): ReactElement {
  const { activeHref } = useOrgUrl();
  const translateApp = useTranslations('common.appRail');
  const translatePanel = useTranslations('common.sidePanel');
  const translateIcon = useTranslations('ui.iconLabels');
  const contextSidebar = useContextSidebar();
  const { refs, slot } = useModalHeaderSlot();
  // What the tool has selected has its own pane here: the app's side panel is
  // showing the tool. Like a split page, only a record the person picked opens
  // it by itself.
  const selection = contextSidebar?.selection ?? null;
  const [isDetailsRequested, setIsDetailsRequested] = useOutputContextOpen(
    `${project.tool}:${project.projectId}`,
    Boolean(selection),
    contextSidebar,
  );
  const isDetailsOpen = Boolean(
    isDetailsRequested && selection && contextSidebar?.isOpen,
  );

  return (
    <div
      className="@container flex min-h-0 flex-1 flex-col"
      data-testid="creative-tool-panel"
    >
      <div className={SHELL_PANEL_HEADER_CLASS}>
        {/* A tool that titles its page names this header; the Editor doesn't. */}
        <div
          className="peer min-w-0 flex-1 truncate empty:hidden [&_h1]:truncate [&_h1]:text-sm [&_h1]:font-medium"
          ref={refs.titleElement}
        />
        <h2 className="hidden min-w-0 flex-1 truncate text-sm font-medium text-foreground peer-empty:block">
          {translateApp(`${project.tool}.label`)}
        </h2>
        <Button
          ariaLabel={translateIcon('close')}
          icon={<X className="size-4" />}
          onClick={close}
          size={ButtonSize.ICON}
          tooltip={translateIcon('close')}
          variant={ButtonVariant.GHOST}
          withWrapper={false}
        />
      </div>
      <div
        className="flex shrink-0 flex-wrap items-center gap-x-2 gap-y-1 border-b border-border px-4 py-1.5"
        data-testid="creative-tool-panel-toolbar"
      >
        <div
          className="flex items-center gap-2 empty:hidden"
          ref={refs.iconActionsElement}
        />
        <div
          className="flex min-w-0 flex-1 items-center gap-2"
          ref={refs.toolsElement}
        />
        <div
          className="flex items-center gap-2 empty:hidden"
          ref={refs.controlsElement}
        />
        <div
          className="flex items-center gap-2 empty:hidden"
          ref={refs.secondaryElement}
        />
        <div
          className="flex items-center gap-2 empty:hidden"
          ref={refs.primaryElement}
        />
        <div className="flex shrink-0 items-center gap-1">
          {selection ? (
            <Button
              aria-pressed={isDetailsOpen}
              ariaLabel={selection.title}
              icon={<PanelRight className="size-4" />}
              onClick={() => {
                if (!isDetailsOpen) {
                  contextSidebar?.reveal();
                }
                setIsDetailsRequested(!isDetailsOpen);
              }}
              size={ButtonSize.ICON}
              tooltip={selection.title}
              variant={ButtonVariant.GHOST}
              withWrapper={false}
            />
          ) : null}
          <Button
            asChild
            size={ButtonSize.ICON}
            variant={ButtonVariant.GHOST}
            withWrapper={false}
          >
            <Link
              aria-label={translatePanel('openFullPage')}
              href={activeHref(getCreativeToolPath(project))}
              title={translatePanel('openFullPage')}
            >
              <ExternalLink aria-hidden="true" className="size-4" />
            </Link>
          </Button>
        </div>
      </div>
      <PageHeaderSlotContext.Provider value={slot}>
        <div className="flex min-h-0 flex-1 flex-col @3xl:flex-row">
          <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto">
            <ErrorBoundary presentation="inline">
              <CreativeToolSurface
                close={close}
                open={open}
                project={project}
              />
            </ErrorBoundary>
          </div>
          {contextSidebar && isDetailsOpen ? (
            <aside
              className="flex h-2/5 min-h-0 shrink-0 flex-col overflow-hidden border-t border-border @3xl:h-auto @3xl:w-72 @3xl:border-l @3xl:border-t-0"
              data-testid="creative-tool-panel-details"
            >
              <WorkspaceContextSidebarRail contextSidebar={contextSidebar} />
            </aside>
          ) : null}
        </div>
      </PageHeaderSlotContext.Provider>
    </div>
  );
}

/**
 * A creative tool on the right of a conversation. It is the same surface the
 * tool's own page renders; the page header's controls fill a toolbar under its title, and
 * the conversation keeps its place beside it.
 */
export default function CreativeToolPanel(): ReactElement | null {
  const { close, open, project } = useCreativeToolPanel();

  if (!project) {
    return null;
  }

  return (
    <AgentOutputHostContext.Provider value={null}>
      <AppPageIntlProvider pages={messages}>
        <ContextSidebarProvider>
          <CreativeToolFrame
            close={close}
            key={`${project.tool}:${project.projectId}`}
            open={open}
            project={project}
          />
        </ContextSidebarProvider>
      </AppPageIntlProvider>
    </AgentOutputHostContext.Provider>
  );
}
