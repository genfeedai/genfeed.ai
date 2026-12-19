'use client';

import { ButtonVariant } from '@genfeedai/contracts';
import {
  selectWorkflowName,
  useWorkflowStore,
} from '@genfeedai/workflows/ui/stores';
import { Button } from '@ui/primitives/button';
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@ui/primitives/dialog';
import Field from '@ui/primitives/field';
import { Form } from '@ui/primitives/form';
import { Input } from '@ui/primitives/input';
import { useTranslations } from 'next-intl';
import { type FormEvent, useState } from 'react';
import type { WorkflowRenameDialogProps } from '@/features/workflows/props/workflow-page-topbar.props';

/** Mount it to open it, so every opening starts from the current name. */
export function WorkflowRenameDialog({
  onOpenChange,
  onRename,
}: WorkflowRenameDialogProps) {
  const translate = useTranslations('common.automation.workflows.actions');
  const currentName = useWorkflowStore(selectWorkflowName);
  const setWorkflowName = useWorkflowStore((state) => state.setWorkflowName);
  const [name, setName] = useState(currentName);
  const [isRenaming, setIsRenaming] = useState(false);
  const nextName = name.trim();
  const canSave = !isRenaming && nextName !== '' && nextName !== currentName;

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!canSave) {
      return;
    }
    setIsRenaming(true);
    setWorkflowName(nextName);
    try {
      await onRename();
    } finally {
      onOpenChange(false);
    }
  };

  return (
    <Dialog
      open
      onOpenChange={(isOpen) => {
        if (!isRenaming) {
          onOpenChange(isOpen);
        }
      }}
    >
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>{translate('renameTitle')}</DialogTitle>
        </DialogHeader>
        <Form
          className="min-h-0 flex-1"
          onSubmit={(event) => void handleSubmit(event)}
        >
          <DialogBody className="flex flex-col gap-4">
            <Field label={translate('renameLabel')}>
              <Input
                aria-label={translate('renameLabel')}
                autoFocus
                disabled={isRenaming}
                maxLength={120}
                onChange={(event) => setName(event.target.value)}
                value={name}
              />
            </Field>
          </DialogBody>
          <DialogFooter>
            <Button
              isDisabled={isRenaming}
              onClick={() => onOpenChange(false)}
              textTransform="none"
              variant={ButtonVariant.GHOST}
              withWrapper={false}
            >
              {translate('renameCancel')}
            </Button>
            <Button
              isDisabled={!canSave}
              isLoading={isRenaming}
              textTransform="none"
              type="submit"
              withWrapper={false}
            >
              {translate('renameSave')}
            </Button>
          </DialogFooter>
        </Form>
      </DialogContent>
    </Dialog>
  );
}
