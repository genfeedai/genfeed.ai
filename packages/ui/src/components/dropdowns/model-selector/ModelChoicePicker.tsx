'use client';

import type { ModelChoicePickerProps } from '@genfeedai/props/ui/model-selector/model-selector.props';
import ModelChoiceDialog from '@ui/dropdowns/model-selector/ModelChoiceDialog';
import ModelSelectorTrigger from '@ui/dropdowns/model-selector/ModelSelectorTrigger';
import { useModelChoiceLabel } from '@ui/dropdowns/model-selector/useModelChoiceLabel';
import { useState } from 'react';

/** The current choice, and the modal that changes it. */
export default function ModelChoicePicker({
  className,
  isDisabled = false,
  shouldFlash,
  triggerRef,
  ...dialogProps
}: ModelChoicePickerProps) {
  const [isOpen, setIsOpen] = useState(false);
  const { costModel, isAuto, label } = useModelChoiceLabel(dialogProps);

  return (
    <>
      <ModelSelectorTrigger
        aria-haspopup="dialog"
        className={className}
        disabled={isDisabled}
        isAutoSelected={isAuto}
        isOpen={isOpen}
        label={label}
        model={costModel}
        onClick={() => setIsOpen(true)}
        ref={triggerRef}
        shouldFlash={shouldFlash}
      />
      <ModelChoiceDialog
        {...dialogProps}
        isOpen={isOpen && !isDisabled}
        onOpenChange={setIsOpen}
      />
    </>
  );
}
