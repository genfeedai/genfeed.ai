'use client';

import { ContextSidebarPanel } from '@contexts/ui/context-sidebar-context';
import { ButtonSize, ButtonVariant, ComponentSize } from '@genfeedai/contracts';
import {
  useWorkflowInputForm,
  WorkflowInputFields,
} from '@genfeedai/workflows/ui/components/WorkflowInputFields';
import { Button } from '@ui/primitives/button';
import { Checkbox } from '@ui/primitives/checkbox';
import { Form } from '@ui/primitives/form';
import Spinner from '@ui/primitives/spinner';
import { Play } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { type FormEvent, useMemo, useState } from 'react';
import type { WorkflowRunPanelProps } from '@/features/workflows/props/workflow-editor-context-panel.props';

export function WorkflowRunPanel({
  inputVariables,
  isRunning,
  onClose,
  onRun,
}: WorkflowRunPanelProps) {
  const translate = useTranslations('common.contextSidebar');
  // The run uses the workflow's own brand; nobody should have to type its ID.
  const fields = useMemo(
    () => inputVariables.filter(({ key }) => key !== 'brandId'),
    [inputVariables],
  );
  const form = useWorkflowInputForm(fields);
  const [saveDefaults, setSaveDefaults] = useState(false);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();

    const inputValues = form.submit();
    if (!inputValues) {
      return;
    }

    await onRun(inputValues, { saveDefaults });
  };

  return (
    <ContextSidebarPanel
      onClose={onClose}
      selection={{
        id: 'run-inputs',
        kind: 'run',
        origin: 'user',
        title: translate('runWorkflow'),
      }}
    >
      <Form
        noValidate
        spacing="none"
        className="flex min-h-0 flex-1 flex-col"
        onSubmit={handleSubmit}
      >
        <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-4">
          <WorkflowInputFields
            errors={form.errors}
            fields={fields}
            idPrefix="workflow-run"
            onValueChange={form.setFieldValue}
            values={form.values}
          />
        </div>

        <div className="space-y-3 border-t border-border p-4">
          <Checkbox
            isChecked={saveDefaults}
            label={
              <span className="text-sm text-foreground">
                Save as defaults for scheduled runs
              </span>
            }
            onChange={(event) => setSaveDefaults(event.target.checked)}
          />
          <Button
            className="w-full"
            icon={
              isRunning ? (
                <Spinner size={ComponentSize.SM} />
              ) : (
                <Play className="size-4" />
              )
            }
            isLoading={isRunning}
            size={ButtonSize.SM}
            type="submit"
            variant={ButtonVariant.DEFAULT}
          >
            Run
          </Button>
        </div>
      </Form>
    </ContextSidebarPanel>
  );
}
