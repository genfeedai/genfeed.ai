'use client';

import { cn } from '@helpers/formatting/cn/cn.util';
import { useDraft } from '@hooks/utils/use-draft/use-draft';
import { Textarea } from '@ui/primitives/textarea';
import { AlignLeft } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';

interface TaskDescriptionFieldProps {
  /** The saved description; read once when the task opens, never again. */
  description: string;
  onSave: (description: string) => Promise<boolean>;
  taskId: string;
}

/** The description is edited where it is read: a click turns it into a field, leaving the field saves it. */
export default function TaskDescriptionField({
  description,
  onSave,
  taskId,
}: TaskDescriptionFieldProps) {
  const translate = useTranslations('pages.tasks.detail');
  const [draft, setDraft] = useDraft(description, taskId);
  const [isEditing, setIsEditing] = useState(false);

  if (!isEditing) {
    return (
      <button
        className="flex w-full items-start gap-2 rounded-md px-1 py-1 text-left text-sm hover:bg-hover"
        onClick={() => setIsEditing(true)}
        type="button"
      >
        <AlignLeft
          aria-hidden="true"
          className="mt-0.5 size-4 shrink-0 text-muted-foreground"
        />
        <span
          className={cn(
            'whitespace-pre-wrap leading-relaxed',
            draft ? 'text-foreground/90' : 'text-muted-foreground',
          )}
        >
          {draft || translate('descriptionPlaceholder')}
        </span>
      </button>
    );
  }

  return (
    <Textarea
      aria-label={translate('descriptionLabel')}
      autoFocus
      onBlur={() => {
        setIsEditing(false);
        if (draft !== description) {
          void onSave(draft);
        }
      }}
      onChange={(event) => setDraft(event.target.value)}
      placeholder={translate('descriptionPlaceholder')}
      rows={4}
      value={draft}
    />
  );
}
