// @vitest-environment jsdom
import { ContextSidebarPanel } from '@contexts/ui/context-sidebar-context';
import { fireEvent, render, screen, within } from '@testing-library/react';
import SectionTopbar from '@ui/layout/section-topbar/SectionTopbar';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const modal = vi.hoisted(() => ({
  close: vi.fn(),
  pathname: '/acme/moonrise/agent/t1',
  workflowId: 'wf-1' as string | null,
}));

vi.mock('./use-workflow-canvas-modal', () => ({
  useWorkflowCanvasModal: () => ({
    close: modal.close,
    open: vi.fn(),
    workflowId: modal.workflowId,
  }),
}));
vi.mock('./use-save-workflow-on-close', () => ({
  useSaveWorkflowOnClose: vi.fn(),
}));
vi.mock('@hooks/navigation/use-org-url', () => ({
  useOrgUrl: () => ({ activeHref: (path: string) => `/acme/moonrise${path}` }),
}));
vi.mock('next/navigation', () => ({ usePathname: () => modal.pathname }));
vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return { useTranslations: translateFromCatalog };
});
vi.mock('@app-i18n/AppPageIntlProvider', () => ({
  default: ({ children }: { children: ReactNode }) => <>{children}</>,
}));
vi.mock('@/features/workflows/components/DesktopGate', () => ({
  DesktopGate: ({ children }: { children: ReactNode }) => <>{children}</>,
}));

// The editor fills the page header and the context panel of whatever hosts it.
vi.mock('next/dynamic', () => ({
  default: () => {
    return function EditorStub({ workflowId }: { workflowId: string }) {
      return (
        <>
          <SectionTopbar
            actions={<button type="button">Run</button>}
            title="Launch pipeline"
          />
          <p>Canvas of {workflowId}</p>
          <input aria-label="Workflow name" />
          <ContextSidebarPanel
            onClose={vi.fn()}
            selection={{
              id: 'node-1',
              kind: 'record',
              origin: 'user',
              title: 'Generate image',
            }}
          >
            <p>Node settings</p>
          </ContextSidebarPanel>
        </>
      );
    };
  },
}));

import WorkflowCanvasModal from './WorkflowCanvasModal';

describe('WorkflowCanvasModal', () => {
  beforeEach(() => {
    modal.close.mockReset();
    modal.pathname = '/acme/moonrise/agent/t1';
    modal.workflowId = 'wf-1';
  });

  it('renders nothing while no workflow is open', () => {
    modal.workflowId = null;
    render(<WorkflowCanvasModal />);

    expect(screen.queryByTestId('workflow-canvas-modal')).toBeNull();
  });

  it("renders nothing over the editor's own page", () => {
    modal.pathname = '/acme/moonrise/automation/workflows/wf-2';
    render(<WorkflowCanvasModal />);

    expect(screen.queryByTestId('workflow-canvas-modal')).toBeNull();
  });

  it("holds the editor, its header controls and the selected node's settings", () => {
    render(<WorkflowCanvasModal />);

    const dialog = within(screen.getByTestId('workflow-canvas-modal'));
    expect(dialog.getByText('Canvas of wf-1')).toBeInTheDocument();
    expect(dialog.getByText('Launch pipeline')).toBeInTheDocument();
    expect(dialog.getByRole('button', { name: 'Run' })).toBeInTheDocument();
    expect(
      within(screen.getByTestId('workflow-canvas-modal-sidebar')).getByText(
        'Node settings',
      ),
    ).toBeInTheDocument();
  });

  it("keeps the editor's buttons out of the dialog header", () => {
    render(<WorkflowCanvasModal />);

    const run = screen.getByRole('button', { name: 'Run' });
    // The close button is the last control of the header row.
    const header = screen.getByRole('button', { name: 'Close' }).parentElement;
    const toolbar = screen.getByTestId('workflow-canvas-modal-toolbar');
    const fullPage = screen.getByRole('link', { name: 'Open full page' });
    expect(header).not.toContainElement(run);
    expect(header).not.toContainElement(fullPage);
    expect(header?.querySelectorAll('button, a')).toHaveLength(1);
    expect(toolbar).toContainElement(run);
    expect(toolbar).toContainElement(fullPage);
  });

  it("links to the workflow's full page", () => {
    render(<WorkflowCanvasModal />);

    expect(
      screen.getByRole('link', { name: 'Open full page' }),
    ).toHaveAttribute('href', '/acme/moonrise/automation/workflows/wf-1');
  });

  it('closes from its button and with Escape, but not from a field', () => {
    render(<WorkflowCanvasModal />);

    fireEvent.keyDown(screen.getByRole('textbox', { name: 'Workflow name' }), {
      key: 'Escape',
    });
    expect(modal.close).not.toHaveBeenCalled();

    fireEvent.keyDown(screen.getByTestId('workflow-canvas-modal'), {
      key: 'Escape',
    });
    expect(modal.close).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(modal.close).toHaveBeenCalledTimes(2);
  });
});
