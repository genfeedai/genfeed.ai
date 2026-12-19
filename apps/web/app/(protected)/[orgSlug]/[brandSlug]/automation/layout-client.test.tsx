import '@testing-library/jest-dom/vitest';
import {
  ContextSidebarOutlet,
  ContextSidebarProvider,
} from '@contexts/ui/context-sidebar-context';
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import AutomationLayout from './layout-client';

const navigation = vi.hoisted(() => ({ pathname: '' }));

vi.mock('next/navigation', () => ({
  usePathname: () => navigation.pathname,
  useSearchParams: () => new URLSearchParams(),
}));

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return { useTranslations: translateFromCatalog };
});

vi.mock('@genfeedai/agent', () => ({
  useAgentChatStore: (selector: (state: object) => unknown) =>
    selector({ activeThreadId: null, threads: [] }),
}));

vi.mock('@/features/workflows/workspace/WorkflowSurfaceInspector', () => ({
  WorkflowSurfaceInspector: () => <p>Workflow summary</p>,
}));

function renderAt(pathname: string) {
  navigation.pathname = pathname;
  render(
    <ContextSidebarProvider>
      <ContextSidebarOutlet testId="context-sidebar" />
      <AutomationLayout>
        <p>Page</p>
      </AutomationLayout>
    </ContextSidebarProvider>,
  );
}

describe('AutomationLayout', () => {
  it('leaves the context sidebar to the workflow editor', () => {
    renderAt('/acme/moonrise/automation/workflows/workflow-1');

    expect(screen.getByText('Page')).toBeInTheDocument();
    expect(screen.getByTestId('context-sidebar')).toBeEmptyDOMElement();
  });

  it('keeps the run summary in the context sidebar on a run page', () => {
    renderAt('/acme/moonrise/automation/runs/run-1');

    expect(screen.getByTestId('context-sidebar')).toHaveTextContent(
      'Workflow summary',
    );
  });
});
