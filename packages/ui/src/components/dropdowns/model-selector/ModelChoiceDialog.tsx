'use client';

import {
  ButtonSize,
  ButtonVariant,
  ModelLifecycle,
} from '@genfeedai/contracts';
import { isGenerationChoiceType } from '@genfeedai/contracts/constants';
import type { ModelChoiceDialogProps } from '@genfeedai/props/ui/model-selector/model-selector.props';
import ModelChoiceOptions from '@ui/dropdowns/model-selector/ModelChoiceOptions';
import { getModelChoiceRows } from '@ui/dropdowns/model-selector/model-selector.utils';
import { Button } from '@ui/primitives/button';
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@ui/primitives/dialog';
import { useTranslations } from 'next-intl';

/**
 * Asks what the result should be, never which model makes it: Genfeed keeps the
 * model behind each choice up to date. An exact model stays reachable for the
 * rare person who needs one.
 */
export default function ModelChoiceDialog({
  isConversationScoped = false,
  isOpen,
  onOpenChange,
  onReset,
  ...options
}: ModelChoiceDialogProps) {
  const translate = useTranslations('ui.modelChoice');
  const { models, selection, type } = options;
  const hasChoices = getModelChoiceRows(options).length > 0;
  // Auto only routes between recommended, priced models.
  const isAutoAvailable =
    (!selection.choiceId && !selection.modelKey) ||
    models.some(
      (model) =>
        model.lifecycle === ModelLifecycle.RECOMMENDED &&
        model.isFree !== true &&
        model.cost > 0 &&
        (!model.isDiscovered || model.reviewStatus === 'approved'),
    );

  return (
    <Dialog onOpenChange={onOpenChange} open={isOpen}>
      <DialogContent size="md">
        <DialogHeader>
          <DialogTitle>
            {isGenerationChoiceType(type) && hasChoices
              ? translate(`title.${type}`)
              : translate('title.other')}
          </DialogTitle>
          <DialogDescription>
            {translate(hasChoices ? 'description' : 'descriptionModels')}
            {isConversationScoped ? ` ${translate('conversationScope')}` : null}
          </DialogDescription>
        </DialogHeader>
        <DialogBody className="-mx-1 flex flex-col gap-3 px-1 py-1">
          <ModelChoiceOptions {...options} isAutoAvailable={isAutoAvailable} />
        </DialogBody>
        <DialogFooter>
          {onReset ? (
            <Button
              className="sm:mr-auto"
              onClick={onReset}
              size={ButtonSize.SM}
              variant={ButtonVariant.GHOST}
              withWrapper={false}
            >
              {translate('reset')}
            </Button>
          ) : null}
          <Button
            onClick={() => onOpenChange(false)}
            size={ButtonSize.SM}
            variant={ButtonVariant.DEFAULT}
            withWrapper={false}
          >
            {translate('done')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
