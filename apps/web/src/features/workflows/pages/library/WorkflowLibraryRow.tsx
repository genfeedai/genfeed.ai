'use client';
import CollectionItemActions from '@ui/collection/CollectionItemActions';
import { Checkbox } from '@ui/primitives/checkbox';
import { useTranslations } from 'next-intl';
import WorkflowFactLine from './WorkflowFactLine';
import WorkflowOpenAction from './WorkflowOpenAction';
import WorkflowScheduleSwitch from './WorkflowScheduleSwitch';
import WorkflowStatusBadges from './WorkflowStatusBadges';
import type { WorkflowLibraryItemProps } from './workflow-library.types';

export default function WorkflowLibraryRow({
  workflow,
  executionCount,
  isReadOnly = false,
  openHref,
  isSelected,
  isSystemWorkflow,
  isCloudStateVisible,
  overflowActions,
  onToggleSelected,
  onToggleSchedule,
}: WorkflowLibraryItemProps) {
  const translate = useTranslations('common.automation.workflows.library');

  return (
    <article
      aria-label={workflow.label}
      className="group min-w-0"
      data-testid="workflow-library-tile"
    >
      <div className="relative">
        <WorkflowOpenAction workflow={workflow} openHref={openHref} />
        {!isReadOnly ? (
          <div
            className="absolute left-2 top-2 flex rounded-md bg-background/90 p-1.5 motion-safe:transition-opacity pointer-fine:opacity-0 pointer-fine:group-hover:opacity-100 focus-within:opacity-100 data-[selected=true]:opacity-100"
            data-selected={isSelected}
          >
            <Checkbox
              aria-label={translate('selectWorkflow', { name: workflow.label })}
              checked={isSelected}
              onCheckedChange={onToggleSelected}
            />
          </div>
        ) : null}
      </div>
      <div className="mt-2 flex items-start justify-between gap-2">
        <h3 className="line-clamp-2 min-w-0 text-sm font-semibold leading-5 text-foreground">
          {workflow.label}
        </h3>
        <CollectionItemActions overflow={overflowActions} />
      </div>
      <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
        <div className="min-w-0">
          {executionCount !== undefined ? (
            <span>{translate('runsCount', { count: executionCount })}</span>
          ) : null}
          <WorkflowFactLine workflow={workflow} />
        </div>
        {!isReadOnly ? (
          <WorkflowScheduleSwitch
            onToggleSchedule={onToggleSchedule}
            workflow={workflow}
          />
        ) : null}
      </div>
      <WorkflowStatusBadges
        isCloudStateVisible={isCloudStateVisible}
        isSystemWorkflow={isSystemWorkflow}
        workflow={workflow}
      />
    </article>
  );
}
