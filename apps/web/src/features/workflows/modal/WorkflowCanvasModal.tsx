'use client';

import AppPageIntlProvider from '@app-i18n/AppPageIntlProvider';
import messages from '@app-i18n/page-scopes/automation';
import {
  ContextSidebarProvider,
  useContextSidebar,
} from '@contexts/ui/context-sidebar-context';
import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import { APP_ROUTES } from '@genfeedai/contracts/constants';
import { cn } from '@genfeedai/helpers/formatting/cn/cn.util';
import { useOrgUrl } from '@hooks/navigation/use-org-url';
import { ErrorBoundary } from '@ui/display/error-boundary/ErrorBoundary';
import { Button } from '@ui/primitives/button';
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogHeader,
  DialogHeaderClose,
  DialogTitle,
} from '@ui/primitives/dialog';
import { PageHeaderSlotContext } from '@ui/primitives/page-header-slot.context';
import { ExternalLink } from 'lucide-react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useTranslations } from 'next-intl';
import type { ReactElement } from 'react';
import { WorkspaceContextSidebarRail } from '@/components/workspace-shell/WorkspaceContextSidebar';
import { useModalHeaderSlot } from '@/features/settings/modal/SettingsModalFrame';
import { DesktopGate } from '@/features/workflows/components/DesktopGate';
import { resolveWorkflowSurfaceRoute } from '@/features/workflows/workspace/workflow-surface-routing';
import { useSaveWorkflowOnClose } from './use-save-workflow-on-close';
import { useWorkflowCanvasModal } from './use-workflow-canvas-modal';

const WorkflowEditor = dynamic(
  () =>
    import(
      '@app/(protected)/[orgSlug]/[brandSlug]/automation/workflows/[id]/WorkflowDetailPageClient'
    ),
  { ssr: false },
);

/** The settings of the selected node. The app's own panel is behind the dialog. */
function WorkflowCanvasSidebar(): ReactElement | null {
  const contextSidebar = useContextSidebar();

  if (!contextSidebar) {
    return null;
  }

  return (
    <aside
      className={cn(
        'hidden w-80 shrink-0 flex-col overflow-hidden border-l border-border',
        contextSidebar.isOpen && 'md:flex',
      )}
      data-testid="workflow-canvas-modal-sidebar"
    >
      <WorkspaceContextSidebarRail contextSidebar={contextSidebar} />
    </aside>
  );
}

function WorkflowCanvas({ workflowId }: { workflowId: string }): ReactElement {
  const saveOnCloseRef = useSaveWorkflowOnClose(workflowId);

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col" ref={saveOnCloseRef}>
      <WorkflowEditor workflowId={workflowId} />
    </div>
  );
}

/**
 * The workflow editor over whatever page the person is on, so they can change
 * a workflow without leaving the conversation. It is the same editor its page
 * renders; the page header's controls fill a toolbar under the dialog's header instead.
 */
export default function WorkflowCanvasModal(): ReactElement | null {
  const { close, workflowId } = useWorkflowCanvasModal();
  const pathname = usePathname();
  const { activeHref } = useOrgUrl();
  const translate = useTranslations('common.contextSidebar');
  const translatePanel = useTranslations('common.sidePanel');
  const translateIcon = useTranslations('ui.iconLabels');
  const { refs, slot } = useModalHeaderSlot();

  // The editor's state is shared by the whole app, so its own page never gets
  // a second canvas on top.
  if (
    !workflowId ||
    resolveWorkflowSurfaceRoute(pathname, new URLSearchParams()).isGraphCanvas
  ) {
    return null;
  }

  return (
    <Dialog onOpenChange={(isOpen) => !isOpen && close()} open>
      <DialogContent
        aria-describedby={undefined}
        className="gap-0 overflow-hidden bg-muted p-0"
        data-testid="workflow-canvas-modal"
        onEscapeKeyDown={(event) => {
          // Escape in a field cancels that edit, not the whole canvas.
          if (
            event.target instanceof HTMLElement &&
            event.target.closest('input, textarea, [contenteditable="true"]')
          ) {
            event.preventDefault();
          }
        }}
        showCloseButton={false}
        size="full"
      >
        <DialogHeader className="h-12 min-w-0 flex-row items-center gap-x-3 border-b border-border py-0 pl-5 pr-2">
          <DialogTitle className="sr-only">{translate('workflow')}</DialogTitle>
          <div className="min-w-0 flex-1 truncate" ref={refs.titleElement} />
          <Button
            asChild
            size={ButtonSize.ICON}
            variant={ButtonVariant.GHOST}
            withWrapper={false}
          >
            <Link
              aria-label={translatePanel('openFullPage')}
              href={activeHref(
                `${APP_ROUTES.AUTOMATION.WORKFLOWS}/${encodeURIComponent(workflowId)}`,
              )}
              title={translatePanel('openFullPage')}
            >
              <ExternalLink aria-hidden="true" className="size-4" />
            </Link>
          </Button>
          <DialogHeaderClose ariaLabel={translateIcon('close')} />
        </DialogHeader>
        {/* The editor's own buttons sit in the canvas, under the window header:
            the header is the title, the full-page link and close. */}
        <div
          className="hidden min-h-12 min-w-0 flex-wrap items-center gap-x-3 gap-y-1 border-b border-border px-5 py-2 has-[>div>*]:flex"
          data-testid="workflow-canvas-modal-toolbar"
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
            data-testid="page-header-secondary"
            ref={refs.secondaryElement}
          />
          <div
            className="flex items-center gap-2 empty:hidden"
            data-testid="page-header-primary"
            ref={refs.primaryElement}
          />
        </div>
        <PageHeaderSlotContext.Provider value={slot}>
          <AppPageIntlProvider pages={messages}>
            <ContextSidebarProvider>
              <DialogBody
                className="flex min-h-0 flex-1 p-0"
                scrollable={false}
              >
                <div className="flex min-h-0 min-w-0 flex-1 flex-col">
                  <DesktopGate>
                    <ErrorBoundary presentation="inline">
                      <WorkflowCanvas
                        key={workflowId}
                        workflowId={workflowId}
                      />
                    </ErrorBoundary>
                  </DesktopGate>
                </div>
                <WorkflowCanvasSidebar />
              </DialogBody>
            </ContextSidebarProvider>
          </AppPageIntlProvider>
        </PageHeaderSlotContext.Provider>
      </DialogContent>
    </Dialog>
  );
}
