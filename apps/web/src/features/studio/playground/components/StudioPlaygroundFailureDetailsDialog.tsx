'use client';

import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import { classifyGenerationFailure } from '@genfeedai/utils/media/generation-failure.util';
import { ClipboardService } from '@services/core/clipboard.service';
import { Badge } from '@ui/primitives/badge';
import { Button } from '@ui/primitives/button';
import {
  DefinitionDetail,
  DefinitionList,
  DefinitionTerm,
} from '@ui/primitives/definition-list';
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@ui/primitives/dialog';
import { Pre } from '@ui/primitives/pre';
import { Copy, RotateCcw, Trash2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { type ReactElement, useCallback } from 'react';
import type { StudioPlaygroundFailureDetailsDialogProps } from '@/features/studio/props/studio-playground.props';

/**
 * The provider's full error and the prompt behind it, in a readable dialog
 * instead of a card-sized box. Reprompt and Remove stay one click away so a
 * reader can act as soon as they know why the generation failed.
 */
export default function StudioPlaygroundFailureDetailsDialog({
  isOpen,
  modelLabel,
  onOpenChange,
  onRemove,
  onReprompt,
  prompt,
  rawError,
  typeLabel,
}: StudioPlaygroundFailureDetailsDialogProps): ReactElement {
  const translate = useTranslations('pages.studioPlayground');
  const detail = rawError?.trim() ?? '';
  const reason = classifyGenerationFailure(detail);

  const copyDetail = useCallback(() => {
    void ClipboardService.getInstance().copyToClipboard(detail);
  }, [detail]);

  const runAndClose = useCallback(
    (action: () => void) => {
      onOpenChange(false);
      action();
    },
    [onOpenChange],
  );

  return (
    <Dialog open={isOpen} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-xl" data-testid="studio-failure-details">
        <DialogHeader className="text-left">
          <DialogTitle>{translate('failure.dialog.title')}</DialogTitle>
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="secondary">{typeLabel}</Badge>
            <DialogDescription>{modelLabel}</DialogDescription>
          </div>
        </DialogHeader>

        <DialogBody className="flex flex-col gap-4">
          <DefinitionList className="flex flex-col gap-4 space-y-0">
            <div>
              <DefinitionTerm variant="label">
                {translate('failure.dialog.reason')}
              </DefinitionTerm>
              <DefinitionDetail>
                {translate(`failure.reasons.${reason}`)}
              </DefinitionDetail>
            </div>

            <div>
              <DefinitionTerm variant="label">
                {translate('failure.dialog.prompt')}
              </DefinitionTerm>
              <DefinitionDetail className="break-words">
                {prompt}
              </DefinitionDetail>
            </div>

            {detail ? (
              <div>
                <DefinitionTerm variant="label">
                  {translate('failure.detailsLabel')}
                </DefinitionTerm>
                <DefinitionDetail>
                  <Pre
                    aria-label={translate('failure.detailsLabel')}
                    className="max-h-72 w-full select-text overflow-auto text-left [overflow-wrap:anywhere]"
                    size="sm"
                  >
                    {detail}
                  </Pre>
                </DefinitionDetail>
              </div>
            ) : null}
          </DefinitionList>
        </DialogBody>

        <DialogFooter>
          {detail ? (
            <Button
              icon={<Copy className="size-3.5" />}
              label={translate('failure.copyDetails')}
              onClick={copyDetail}
              size={ButtonSize.SM}
              variant={ButtonVariant.SECONDARY}
              withWrapper={false}
            />
          ) : null}
          <Button
            icon={<Trash2 className="size-3.5" />}
            label={translate('remove')}
            onClick={() => runAndClose(onRemove)}
            size={ButtonSize.SM}
            variant={ButtonVariant.SECONDARY}
            withWrapper={false}
          />
          <Button
            icon={<RotateCcw className="size-3.5" />}
            label={translate('reprompt')}
            onClick={() => runAndClose(onReprompt)}
            size={ButtonSize.SM}
            variant={ButtonVariant.DEFAULT}
            withWrapper={false}
          />
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
