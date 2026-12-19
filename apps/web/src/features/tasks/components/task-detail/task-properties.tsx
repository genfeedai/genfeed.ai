'use client';

import {
  TaskPrioritySelect,
  TaskStatusSelect,
} from '@app/(protected)/[orgSlug]/[brandSlug]/tasks/task-pills';
import { useBrand } from '@contexts/user/brand-context/brand-context';
import { getRelativeTime } from '@helpers/formatting/date/date.helper';
import type { CreateTaskInput, Task } from '@services/management/tasks.service';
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
import type { AgentThreadMember } from '@/components/workspace-shell/props/agent-threads-panel.props';
import { useAgentThreadMembers } from '@/components/workspace-shell/use-agent-thread-members';

/** A task is handed to an agent through `assigneeAgentId`, never through this list of people. */
const AGENT_ASSIGNEE = '__agent__';

interface TaskPropertiesProps {
  onChange: (
    input: Pick<CreateTaskInput, 'assigneeUserId' | 'priority' | 'status'>,
  ) => void;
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

/** Keeps a name or email as written: the dropdown title-cases its text. */
function AssigneeLabel({ member }: { member: AgentThreadMember }) {
  return (
    <span className="flex min-w-0 items-center gap-2 normal-case">
      <Avatar name={member.name} size="xs" src={member.avatarUrl} />
      <span className="truncate">{member.name}</span>
    </span>
  );
}

/** The task's properties, one labelled field each, the way the person edits them in place. */
export default function TaskProperties({
  onChange,
  task,
}: TaskPropertiesProps) {
  const translate = useTranslations('pages.tasks.detail');
  const { brands } = useBrand();
  const { isLoading, members, membersById } = useAgentThreadMembers();
  const brand = task.brandId
    ? brands.find((candidate) => candidate.id === task.brandId)
    : undefined;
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
              onChange({ assigneeUserId: userId || null });
            }
          }}
          value={assignee}
        >
          <SelectTrigger
            aria-label={translate('assigneeSelect')}
            variant="ghost"
            className="w-auto px-1.5"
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
                const member = membersById.get(assignee);
                return member ? (
                  <AssigneeLabel member={member} />
                ) : (
                  <span className="text-muted-foreground">
                    {assignee
                      ? isLoading
                        ? '…'
                        : translate('unavailableAssignee')
                      : translate('unassigned')}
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
            ) : (
              <SelectItem value="">{translate('unassigned')}</SelectItem>
            )}
            {members.map((member) => (
              <SelectItem key={member.userId} value={member.userId}>
                <AssigneeLabel member={member} />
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
