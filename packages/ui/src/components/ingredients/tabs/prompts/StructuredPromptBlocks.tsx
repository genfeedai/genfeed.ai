'use client';

import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import type { StructuredPromptSlotSource } from '@genfeedai/contracts/api-types/contracts/structured-asset-prompt.contract';
import { cn } from '@genfeedai/helpers/formatting/cn/cn.util';
import type { StructuredPromptBlocksProps } from '@genfeedai/props/ui/generation-setup/generation-harness.props';
import { CopyButton } from '@ui/buttons/CopyButton';
import { formatHumanStructuredPrompt } from '@ui/ingredients/tabs/prompts/structured-prompt-blocks.util';
import { Badge } from '@ui/primitives/badge';
import { Button } from '@ui/primitives/button';
import { ChevronDown, ChevronRight, Pencil } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';

const SOURCE_BADGE_VARIANT: Record<
  StructuredPromptSlotSource,
  'default' | 'secondary' | 'outline'
> = {
  brand: 'secondary',
  enhanced: 'outline',
  user: 'default',
};

export default function StructuredPromptBlocks({
  className,
  onEditSlots,
  slotProvenance,
  structuredPrompt,
  wirePrompt,
}: StructuredPromptBlocksProps) {
  const translate = useTranslations('ui.generationHarness.structuredPrompt');
  const [isWirePromptOpen, setIsWirePromptOpen] = useState(false);

  const view = formatHumanStructuredPrompt(structuredPrompt, slotProvenance);

  if (view.sections.length === 0 && !wirePrompt) {
    return null;
  }

  return (
    <div
      className={cn('space-y-3', className)}
      data-testid="structured-prompt-blocks"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs font-medium text-muted-foreground">
          {translate('title')}
        </p>
        <div className="flex items-center gap-1.5">
          {onEditSlots ? (
            <Button
              icon={<Pencil className="size-3.5" />}
              label={translate('editSlots')}
              onClick={onEditSlots}
              size={ButtonSize.SM}
              variant={ButtonVariant.GHOST}
              withWrapper={false}
            />
          ) : null}
          {view.text ? (
            <CopyButton
              copiedLabel={translate('copied')}
              label={translate('copyFormatted')}
              size={ButtonSize.XS}
              value={view.text}
            />
          ) : null}
        </div>
      </div>

      {view.sections.length > 0 ? (
        <dl className="space-y-2.5">
          {view.sections.map((section) => (
            <div
              key={section.key}
              className="space-y-0.5"
              data-slot-key={section.key}
            >
              <dt className="flex flex-wrap items-center gap-1.5">
                <span className="text-2xs font-semibold tracking-wider text-muted-foreground">
                  {section.heading}
                </span>
                {section.source ? (
                  <Badge
                    className="h-4 px-1.5 text-2xs font-medium"
                    variant={SOURCE_BADGE_VARIANT[section.source]}
                  >
                    {translate(`source.${section.source}`)}
                  </Badge>
                ) : null}
              </dt>
              <dd className="whitespace-pre-wrap break-words text-sm leading-relaxed text-foreground">
                {section.value}
              </dd>
            </div>
          ))}
        </dl>
      ) : null}

      {wirePrompt ? (
        <div className="border-t border-border/60 pt-2">
          <button
            aria-expanded={isWirePromptOpen}
            className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
            onClick={() => setIsWirePromptOpen((open) => !open)}
            type="button"
          >
            {isWirePromptOpen ? (
              <ChevronDown aria-hidden="true" className="size-3.5" />
            ) : (
              <ChevronRight aria-hidden="true" className="size-3.5" />
            )}
            <span>{translate('wirePromptToggle')}</span>
          </button>
          {isWirePromptOpen ? (
            <pre
              className="mt-2 whitespace-pre-wrap break-words rounded-md border border-border/60 bg-muted/40 p-2.5 font-sans text-xs leading-relaxed text-foreground/85"
              data-testid="structured-prompt-wire-text"
            >
              {wirePrompt}
            </pre>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
