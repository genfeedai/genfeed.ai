'use client';

import { ButtonSize, ButtonVariant, ComponentSize } from '@genfeedai/contracts';
import { Button } from '@genfeedai/ui/primitives/button';
import Spinner from '@genfeedai/ui/primitives/spinner';
import { Check, Cloud, CloudOff } from 'lucide-react';
import type { ReactNode } from 'react';
import { useSettingsStore } from '../stores/settingsStore';
import { useWorkflowStore } from '../stores/workflow';
import type { SaveIndicatorProps } from './types';

function SaveStatus({
  icon,
  label,
  variant,
}: {
  icon: ReactNode;
  label: string;
  variant: 'info' | 'secondary';
}) {
  return (
    <div
      className={`flex items-center gap-1.5 text-xs ${variant === 'info' ? 'text-info' : 'text-muted-foreground'}`}
    >
      {icon}
      <span>{label}</span>
    </div>
  );
}

/**
 * Auto-save status indicator
 */
export function SaveIndicator({
  isDirty: isDirtyProp,
  isSaving: isSavingProp,
}: SaveIndicatorProps) {
  const storeIsDirty = useWorkflowStore((state) => state.isDirty);
  const storeIsSaving = useWorkflowStore((state) => state.isSaving);
  const workflowId = useWorkflowStore((state) => state.workflowId);
  const autoSaveEnabled = useSettingsStore((state) => state.autoSaveEnabled);
  const toggleAutoSave = useSettingsStore((state) => state.toggleAutoSave);
  const isDirty = isDirtyProp ?? storeIsDirty;
  const isSaving = isSavingProp ?? storeIsSaving;
  const isPersisted = Boolean(workflowId);

  if (!autoSaveEnabled) {
    return (
      <Button
        withWrapper={false}
        variant={ButtonVariant.GHOST}
        size={ButtonSize.INLINE}
        onClick={toggleAutoSave}
        tooltip="Click to enable auto-save"
      >
        <CloudOff className="size-3.5" />
        <span>Auto-save off</span>
      </Button>
    );
  }

  if (isSaving) {
    return (
      <SaveStatus
        icon={<Spinner size={ComponentSize.SM} />}
        label="Saving…"
        variant="info"
      />
    );
  }

  if (isDirty || !isPersisted) {
    return (
      <SaveStatus
        icon={<Cloud className="size-3.5" />}
        label="Unsaved"
        variant="secondary"
      />
    );
  }

  return (
    // ui-guard-allow:button-restyle -- saved state is a success-toned status that is also the auto-save toggle
    <Button
      withWrapper={false}
      variant={ButtonVariant.GHOST}
      size={ButtonSize.INLINE}
      onClick={toggleAutoSave}
      tooltip="Click to disable auto-save"
      className="text-xs text-success hover:text-success/80"
    >
      <Check className="size-3.5" />
      <span>Saved</span>
    </Button>
  );
}
