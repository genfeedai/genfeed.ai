'use client';

import {
  TaskPrioritySelect,
  TaskStatusSelect,
} from '@app/(protected)/[orgSlug]/[brandSlug]/tasks/task-pills';
import { useBrand } from '@contexts/user/brand-context/brand-context';
import type { TaskPriority, TaskStatus } from '@genfeedai/contracts/interfaces';
import { getRelativeTime } from '@helpers/formatting/date/date.helper';
import type { Task } from '@services/management/tasks.service';
import { Avatar } from '@ui/primitives/avatar';
import { BrandAvatar } from '@ui/primitives/brand-avatar';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@ui/primitives/select';
import { Bot } from 'lucide-react';
import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import { useAgentThreadMembers } from '@/components/workspace-shell/use-agent-thread-members';

/** A task is handed to an agent through `assigneeAgentId`, never through this list of people. */
const AGENT_ASSIGNEE = '__agent__';

interface TaskPropertiesProps {
  onChange: (input: {
    assigneeUserId?: string;
    priority?: TaskPriority;
    status?: TaskStatus;
  }) => void;
  task: Task;
}

function Field({ children, label }: { children: ReactNode; label: string }) {
  return (
    <div className="border-b border-border py-3 last:border-b-0">
      <span className="mb-1 block text-xs font-medium text-foreground">
        {label}
      </span>
      <div className="flex min-h-7 items-center text-sm text-foreground">
        {children}
      </div>
    </div>
  );
}

/** The task's properties, one labelled field each, the way the person edits them in place. */
export default function TaskProperties({
  onChange,
  task,
}: TaskPropertiesProps) {
  const translate = useTranslations('pages.tasks.detail');
  const { brands } = useBrand();
  const { members } = useAgentThreadMembers();
  const brand = task.brandId
    ? brands.find((candidate) => candidate.id === task.brandId)
    : undefined;
  const people = members.filter(
    (member) =>
      !`${member.roleKey ?? ''} ${member.roleLabel ?? ''}`
        .toLowerCase()
        .includes('agent'),
  );
  const assignee =
    task.assigneeUserId ?? (task.assigneeAgentId ? AGENT_ASSIGNEE : '');

  return (
    <div data-testid="task-properties">
      <Field label={translate('statusLabel')}>
        <TaskStatusSelect
          ariaLabel={translate('statusLabel')}
          onChange={(status) => onChange({ status })}
          value={task.status}
        />
      </Field>
      <Field label={translate('priorityLabel')}>
        <TaskPrioritySelect
          ariaLabel={translate('priorityLabel')}
          onChange={(priority) => onChange({ priority })}
          value={task.priority}
        />
      </Field>
      <Field label={translate('assignee')}>
        <Select
          onValueChange={(userId) => {
            if (userId !== AGENT_ASSIGNEE) {
              onChange({ assigneeUserId: userId });
            }
          }}
          value={assignee}
        >
          <SelectTrigger
            aria-label={translate('assigneeSelect')}
            className="h-8 w-auto gap-2 border-0 bg-transparent px-1.5 shadow-none hover:bg-hover"
          >
            <SelectValue placeholder={translate('unassigned')}>
              {() => {
                if (assignee === AGENT_ASSIGNEE) {
                  return (
                    <span className="flex items-center gap-2">
                      <Avatar
                        fallback={
                          <Bot aria-hidden="true" className="size-3.5" />
                        }
                        name={translate('agentAssignee')}
                        size="xs"
                      />
                      {translate('agentAssignee')}
                    </span>
                  );
                }
                const member = people.find(
                  (candidate) => candidate.userId === assignee,
                );
                return member ? (
                  <span className="flex items-center gap-2">
                    <Avatar
                      name={member.name}
                      size="xs"
                      src={member.avatarUrl}
                    />
                    {member.name}
                  </span>
                ) : (
                  <span className="text-muted-foreground">
                    {translate('unassigned')}
                  </span>
                );
              }}
            </SelectValue>
          </SelectTrigger>
          <SelectContent>
            {task.assigneeAgentId && !task.assigneeUserId ? (
              <SelectItem disabled value={AGENT_ASSIGNEE}>
                {translate('agentAssignee')}
              </SelectItem>
            ) : null}
            {people.map((member) => (
              <SelectItem key={member.userId} value={member.userId}>
                <span className="flex items-center gap-2">
                  <Avatar name={member.name} size="xs" src={member.avatarUrl} />
                  {member.name}
                </span>
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>
      <Field label={translate('brand')}>
        {brand ? (
          <span className="flex items-center gap-2">
            <BrandAvatar
              alt={brand.label}
              name={brand.label}
              size="xs"
              src={brand.logoUrl}
            />
            {brand.label}
          </span>
        ) : (
          <span className="text-muted-foreground">
            {translate('brandNone')}
          </span>
        )}
      </Field>
      <Field label={translate('created')}>
        <span className="text-muted-foreground">
          {getRelativeTime(task.createdAt)}
        </span>
      </Field>
      <Field label={translate('updated')}>
        <span className="text-muted-foreground">
          {getRelativeTime(task.updatedAt)}
        </span>
      </Field>
    </div>
  );
}
