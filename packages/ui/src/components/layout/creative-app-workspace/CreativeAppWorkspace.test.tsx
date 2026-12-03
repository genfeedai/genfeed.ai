import { render, screen } from '@testing-library/react';
import CreativeAppWorkspace from '@ui/layout/creative-app-workspace/CreativeAppWorkspace';
import CreativeProjectsEmptyState from '@ui/layout/creative-app-workspace/CreativeProjectsEmptyState';
import { FolderOpen } from 'lucide-react';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';

// The shell needs the workspace host; a stub that shows what it was told keeps
// the spec on this component's own wiring.
vi.mock('@ui/layout/agent-output-layout/AgentOutputShell', () => ({
  default: ({
    agent,
    agentTitle,
    children,
    isOutputHidden,
    outputLabel,
  }: {
    agent: ReactNode;
    agentTitle: string;
    children: ReactNode;
    isOutputHidden?: boolean;
    outputLabel: string;
  }) => (
    <div>
      <section aria-label={agentTitle}>{agent}</section>
      <section aria-label={outputLabel} hidden={isOutputHidden}>
        {children}
      </section>
    </div>
  ),
}));

describe('CreativeAppWorkspace', () => {
  it('shows the New pane and the projects column once the brand has projects', () => {
    render(
      <CreativeAppWorkspace
        agent={<p>Prompt</p>}
        agentTitle="New"
        outputLabel="Projects"
      >
        <p>First project</p>
      </CreativeAppWorkspace>,
    );

    expect(screen.getByRole('region', { name: 'New' })).toHaveTextContent(
      'Prompt',
    );
    expect(screen.getByRole('region', { name: 'Projects' })).toHaveTextContent(
      'First project',
    );
  });

  it('gives the New pane the page while the brand has no projects', () => {
    render(
      <CreativeAppWorkspace
        agent={<p>Prompt</p>}
        agentTitle="New"
        outputLabel="Projects"
      >
        <CreativeProjectsEmptyState
          icon={FolderOpen}
          isNoProjects
          title="No projects yet"
        />
      </CreativeAppWorkspace>,
    );

    expect(screen.getByRole('region', { name: 'New' })).toBeVisible();
    expect(
      screen.queryByRole('region', { name: 'Projects' }),
    ).not.toBeInTheDocument();
  });

  it('keeps the projects column for a search with no match', () => {
    render(
      <CreativeAppWorkspace
        agent={<p>Prompt</p>}
        agentTitle="New"
        outputLabel="Projects"
      >
        <CreativeProjectsEmptyState icon={FolderOpen} title="Nothing matches" />
      </CreativeAppWorkspace>,
    );

    expect(screen.getByRole('region', { name: 'Projects' })).toBeVisible();
  });
});
