import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

vi.mock('../canvas/WorkflowCanvas', () => ({
  WorkflowCanvas: () => <div data-testid="workflow-canvas" />,
}));

vi.mock('../toolbar/BottomBar', () => ({
  BottomBar: () => <div data-testid="bottom-bar" />,
}));

vi.mock('./SmallGraphViewportGuard', () => ({
  SmallGraphViewportGuard: () => null,
}));

vi.mock('./WorkflowValidationAlert', () => ({
  WorkflowValidationAlert: () => null,
}));

describe('WorkflowEditorShell runtime smoke test', () => {
  it('renders without throwing when the canvas subtree is stubbed', async () => {
    const { WorkflowEditorShell } = await import('./WorkflowEditorShell');

    render(
      <WorkflowEditorShell canvasTools={<div data-testid="canvas-tools" />} />,
    );

    expect(screen.getByTestId('canvas-tools')).toBeTruthy();
    expect(screen.getByTestId('workflow-canvas')).toBeTruthy();
    expect(screen.getByTestId('bottom-bar')).toBeTruthy();
  });
});
