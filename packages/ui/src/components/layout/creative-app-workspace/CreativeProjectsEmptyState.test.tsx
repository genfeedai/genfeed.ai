import { render, screen } from '@testing-library/react';
import CreativeProjectsEmptyState from '@ui/layout/creative-app-workspace/CreativeProjectsEmptyState';
import { Film } from 'lucide-react';
import { describe, expect, it } from 'vitest';

describe('CreativeProjectsEmptyState', () => {
  it('pads the empty card inside its column', () => {
    const { container } = render(
      <CreativeProjectsEmptyState
        icon={Film}
        description="Start one."
        title="No projects"
      />,
    );

    expect(screen.getByText('No projects')).toBeInTheDocument();
    expect(container.firstElementChild).toHaveClass('p-4');
  });

  it('marks the output empty only when there are no projects at all', () => {
    const { container, rerender } = render(
      <CreativeProjectsEmptyState
        icon={Film}
        description="Start one."
        isNoProjects
        title="No projects"
      />,
    );
    expect(container.firstElementChild).toHaveAttribute(
      'data-output-empty',
      'true',
    );

    rerender(
      <CreativeProjectsEmptyState
        icon={Film}
        description="Nothing matches."
        title="No match"
      />,
    );
    expect(container.firstElementChild).not.toHaveAttribute(
      'data-output-empty',
    );
  });
});
