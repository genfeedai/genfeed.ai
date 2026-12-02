'use client';

import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import type { PromptCatalogPrompt } from '@genfeedai/contracts/constants/prompt-catalog.constant';
import { Button } from '@ui/primitives/button';
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@ui/primitives/dialog';
import { Input } from '@ui/primitives/input';
import { Label } from '@ui/primitives/label';
import { Pre } from '@ui/primitives/pre';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import {
  fillLibraryPrompt,
  libraryPromptTitle,
  libraryPromptValueLabel,
  libraryPromptValueNames,
} from './library-prompt.util';

interface LibraryPromptValuesDialogProps {
  onClose: () => void;
  /** Receives the prompt text with the filled values in. */
  onOpen: (prompt: PromptCatalogPrompt, text: string) => void;
  prompt: PromptCatalogPrompt;
}

/** Collects a prompt's `{{values}}` with a live preview, then opens it. */
export default function LibraryPromptValuesDialog({
  onClose,
  onOpen,
  prompt,
}: LibraryPromptValuesDialogProps) {
  const translate = useTranslations('pages.library.prompts');
  const [values, setValues] = useState<Record<string, string>>({});
  const filled = fillLibraryPrompt(prompt.text, values);

  return (
    <Dialog onOpenChange={(open) => (open ? undefined : onClose())} open>
      <DialogContent size="lg">
        <DialogTitle>{libraryPromptTitle(prompt)}</DialogTitle>
        <DialogDescription>{translate('dialog.description')}</DialogDescription>
        <DialogBody>
          <div className="flex flex-col gap-4">
            {libraryPromptValueNames(prompt.text).map((name) => (
              <div className="flex flex-col gap-1.5" key={name}>
                <Label htmlFor={`library-prompt-${name}`}>
                  {libraryPromptValueLabel(name)}
                </Label>
                <Input
                  id={`library-prompt-${name}`}
                  onChange={(event) =>
                    setValues((current) => ({
                      ...current,
                      [name]: event.target.value,
                    }))
                  }
                  value={values[name] ?? ''}
                />
              </div>
            ))}
            <div className="flex flex-col gap-1">
              <p className="text-xs font-medium text-muted-foreground">
                {translate('details.prompt')}
              </p>
              <Pre
                className="max-h-40 overflow-y-auto rounded-md"
                data-testid="library-prompt-preview"
              >
                {filled}
              </Pre>
            </div>
            <div className="flex justify-end gap-2">
              <Button
                onClick={onClose}
                size={ButtonSize.SM}
                variant={ButtonVariant.SECONDARY}
              >
                {translate('dialog.cancel')}
              </Button>
              <Button
                onClick={() => onOpen(prompt, filled)}
                size={ButtonSize.SM}
                variant={ButtonVariant.DEFAULT}
              >
                {translate('dialog.open')}
              </Button>
            </div>
          </div>
        </DialogBody>
      </DialogContent>
    </Dialog>
  );
}
