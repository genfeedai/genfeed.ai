'use client';

import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import { cn } from '@helpers/formatting/cn/cn.util';
import type { Task } from '@services/management/tasks.service';
import { Button } from '@ui/primitives/button';
import { Input } from '@ui/primitives/input';
import { ChevronDown, Plus } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useRef, useState } from 'react';
import TaskCompleteCircle from './task-complete-circle';

interface TaskSubTasksProps {
  onAdd: (title: string) => Promise<boolean>;
  onToggle: (child: Task) => void;
  subTasks: Task[];
}

/** A task's sub-tasks: tap the circle to finish one, add the next one in place. */
export default function TaskSubTasks({
  onAdd,
  onToggle,
  subTasks,
}: TaskSubTasksProps) {
  const translate = useTranslations('pages.tasks.detail');
  const [isOpen, setIsOpen] = useState(true);
  const [isShowingDone, setIsShowingDone] = useState(false);
  const [isAdding, setIsAdding] = useState(false);
  const [draft, setDraft] = useState('');
  const isCancelled = useRef(false);
  const doneCount = subTasks.filter((child) => child.status === 'done').length;
  const shown = isShowingDone
    ? subTasks
    : subTasks.filter((child) => child.status !== 'done');

  const submit = async () => {
    const title = isCancelled.current ? '' : draft.trim();
    isCancelled.current = false;
    setIsAdding(false);
    setDraft('');
    if (title) {
      await onAdd(title);
    }
  };

  return (
    <section className="space-y-1" data-testid="task-sub-tasks">
      <div className="flex items-center gap-2 border-b border-border pb-2">
        <Button
          aria-expanded={isOpen}
          onClick={() => setIsOpen(!isOpen)}
          size={ButtonSize.SM}
          variant={ButtonVariant.GHOST}
          withWrapper={false}
        >
          <ChevronDown
            aria-hidden="true"
            className={cn(
              'size-4 text-muted-foreground transition-transform',
              !isOpen && '-rotate-90',
            )}
          />
          {translate('subTasks')}
        </Button>
        <span className="text-xs text-muted-foreground">
          {doneCount}/{subTasks.length}
        </span>
        {subTasks.length > 0 ? (
          <Button
            className="ml-auto"
            label={
              isShowingDone
                ? translate('hideCompleted')
                : translate('showCompleted')
            }
            onClick={() => setIsShowingDone(!isShowingDone)}
            size={ButtonSize.XS}
            variant={ButtonVariant.GHOST}
          />
        ) : null}
      </div>
      {isOpen ? (
        <ul>
          {shown.map((child) => (
            <li
              className="flex items-start gap-3 border-b border-border py-2.5"
              key={child.id}
            >
              <TaskCompleteCircle
                ariaLabel={
                  child.status === 'done'
                    ? translate('subTaskReopen')
                    : translate('subTaskMarkDone')
                }
                isChecked={child.status === 'done'}
                onToggle={() => onToggle(child)}
                priority={child.priority}
                size="sm"
              />
              <span
                className={cn(
                  'min-w-0 flex-1 text-sm',
                  child.status === 'done'
                    ? 'text-muted-foreground line-through'
                    : 'text-foreground',
                )}
              >
                {child.title}
              </span>
            </li>
          ))}
          <li className="py-2.5">
            {isAdding ? (
              <Input
                aria-label={translate('subTaskPlaceholder')}
                autoFocus
                onBlur={() => void submit()}
                onChange={(event) => setDraft(event.target.value)}
                onKeyDown={(event) => {
                  // Leaving the field saves it, so Enter and Escape leave it.
                  if (event.key === 'Enter') {
                    event.preventDefault();
                    event.currentTarget.blur();
                  }
                  if (event.key === 'Escape') {
                    isCancelled.current = true;
                    event.currentTarget.blur();
                  }
                }}
                placeholder={translate('subTaskPlaceholder')}
                value={draft}
              />
            ) : (
              <Button
                onClick={() => setIsAdding(true)}
                size={ButtonSize.SM}
                variant={ButtonVariant.GHOST}
                withWrapper={false}
              >
                <Plus aria-hidden="true" className="size-4" />
                {translate('addSubTask')}
              </Button>
            )}
          </li>
        </ul>
      ) : null}
    </section>
  );
}
