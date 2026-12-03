import type { CreativeProjectsEmptyStateProps } from '@genfeedai/props/ui/layout/creative-app-layout.props';
import { useCreativeProjectsState } from '@ui/layout/creative-app-workspace/creative-projects-state.context';
import { EmptyState } from '@ui/primitives/empty-state';
import { type ReactElement, useEffect } from 'react';

/**
 * The empty state of a creative app's projects list: the Editor's card with
 * its icon, title and one line, padded inside its column. Every app's list uses
 * it, for "no projects" and for "nothing matches the search". "No projects"
 * (`isNoProjects`) tells the workspace to give the whole page to the New pane,
 * so only a search with no match stays on screen.
 */
export default function CreativeProjectsEmptyState({
  description,
  icon,
  isNoProjects = false,
  title,
}: CreativeProjectsEmptyStateProps): ReactElement {
  const reportNoProjects = useCreativeProjectsState();
  // use-effect-audit: ignore tells the workspace the list has no projects while it shows
  useEffect(() => {
    if (!isNoProjects) return;
    reportNoProjects(true);
    return () => reportNoProjects(false);
  }, [isNoProjects, reportNoProjects]);

  return (
    <div className="p-4">
      <EmptyState
        description={description}
        icon={icon}
        surface="card"
        title={title}
      />
    </div>
  );
}
