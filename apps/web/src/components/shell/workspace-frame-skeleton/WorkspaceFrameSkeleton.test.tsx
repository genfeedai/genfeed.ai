// @vitest-environment jsdom
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import WorkspaceFrameSkeleton from './WorkspaceFrameSkeleton';

describe('WorkspaceFrameSkeleton', () => {
  it('announces the load once, as one status with the given label', () => {
    render(<WorkspaceFrameSkeleton label="Loading your workspace" />);

    expect(screen.getAllByRole('status')).toHaveLength(1);
    expect(
      screen.getByRole('status', { name: 'Loading your workspace' }),
    ).toHaveAttribute('aria-busy', 'true');
  });

  it('prints no loading copy on screen', () => {
    render(<WorkspaceFrameSkeleton label="Loading your workspace" />);

    expect(
      screen.queryByText('Loading your workspace'),
    ).not.toBeInTheDocument();
  });

  it('holds the place of the sidebar without offering a navigation yet', () => {
    render(<WorkspaceFrameSkeleton label="Loading your workspace" />);

    expect(
      screen.getByTestId('workspace-frame-skeleton-sidebar'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('navigation')).not.toBeInTheDocument();
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
  });
});
