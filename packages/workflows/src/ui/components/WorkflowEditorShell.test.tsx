import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { WorkflowEditorShell } from './WorkflowEditorShell';

vi.mock('../canvas/WorkflowCanvas', () => ({
  WorkflowCanvas: ({ hasCanvasTools }: { hasCanvasTools?: boolean }) => (
    <div data-leaves-room-for-tools={Boolean(hasCanvasTools)}>
      Shared Workflow Canvas
    </div>
  ),
}));

vi.mock('../toolbar/BottomBar', () => ({
  BottomBar: () => <div>Shared Bottom Bar</div>,
}));

vi.mock('./SmallGraphViewportGuard', () => ({
  SmallGraphViewportGuard: () => <div>Shared Viewport Guard</div>,
}));

// Its copy comes from the host app's messages; it has its own test.
vi.mock('./WorkflowValidationAlert', () => ({
  WorkflowValidationAlert: () => null,
}));

describe('WorkflowEditorShell', () => {
  it('renders the shared editor layout around injected app content', () => {
    render(
      <WorkflowEditorShell
        canvasTools={<div>Canvas Tools</div>}
        modalContent={<div>Modal Host</div>}
      />,
    );

    expect(screen.getByText('Canvas Tools')).toBeTruthy();
    expect(screen.getByText('Shared Workflow Canvas')).toBeTruthy();
    expect(screen.getByText('Shared Bottom Bar')).toBeTruthy();
    expect(screen.getByText('Shared Viewport Guard')).toBeTruthy();
    expect(screen.getByText('Modal Host')).toBeTruthy();
  });

  it('uses the host page main landmark without nesting another', () => {
    render(
      <main>
        <WorkflowEditorShell />
      </main>,
    );

    expect(screen.getAllByRole('main')).toHaveLength(1);
    expect(screen.getByText('Shared Workflow Canvas')).toBeTruthy();
  });

  it('tells the canvas to leave room only when tools float over it', () => {
    const { rerender } = render(
      <WorkflowEditorShell canvasTools={<div>Canvas Tools</div>} />,
    );
    const leavesRoom = () =>
      screen.getByText('Shared Workflow Canvas').dataset.leavesRoomForTools;

    expect(leavesRoom()).toBe('true');

    rerender(<WorkflowEditorShell />);

    expect(leavesRoom()).toBe('false');
  });
});
