'use client';

import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import { cn } from '@genfeedai/helpers/formatting/cn/cn.util';
import type { StructuredPromptDiffProps } from '@genfeedai/props/ui/generation-setup/generation-harness.props';
import {
  diffHumanStructuredPromptSections,
  type HumanStructuredPromptDiffRow,
} from '@ui/ingredients/tabs/prompts/structured-prompt-blocks.util';
import { Badge } from '@ui/primitives/badge';
import { Button } from '@ui/primitives/button';
import { useTranslations } from 'next-intl';
import { useState } from 'react';

const DIFF_STATUS_VARIANT: Record<
  HumanStructuredPromptDiffRow['status'],
  'success' | 'warning' | 'destructive' | 'outline'
> = {
  added: 'success',
  changed: 'warning',
  removed: 'destructive',
  unchanged: 'outline',
};

export default function StructuredPromptDiff({
  after,
  before,
  className,
  label,
}: StructuredPromptDiffProps) {
  const translate = useTranslations(
    'ui.generationHarness.structuredPrompt.diff',
  );
  const [showUnchanged, setShowUnchanged] = useState(false);

  const rows = diffHumanStructuredPromptSections(before, after);
  const changedRows = rows.filter((row) => row.status !== 'unchanged');
  const unchangedCount = rows.length - changedRows.length;
  const visibleRows = showUnchanged ? rows : changedRows;

  return (
    <section
      aria-label={label ?? translate('title')}
      className={cn('space-y-2.5', className)}
      data-testid="structured-prompt-diff"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs font-medium text-muted-foreground">
          {label ?? translate('title')}
        </p>
        {unchangedCount > 0 ? (
          <Button
            label={
              showUnchanged
                ? translate('hideUnchanged')
                : translate('showUnchanged', { count: unchangedCount })
            }
            onClick={() => setShowUnchanged((open) => !open)}
            size={ButtonSize.SM}
            variant={ButtonVariant.GHOST}
            withWrapper={false}
          />
        ) : null}
      </div>

      {visibleRows.length === 0 ? (
        <p className="text-xs text-muted-foreground">{translate('empty')}</p>
      ) : (
        <ul className="space-y-2">
          {visibleRows.map((row) => (
            <li
              key={row.key}
              className="space-y-1 rounded-md border border-border/70 bg-muted/20 p-2.5"
              data-diff-status={row.status}
              data-slot-key={row.key}
            >
              <div className="flex flex-wrap items-center justify-between gap-1.5">
                <span className="text-2xs font-semibold tracking-wider text-muted-foreground">
                  {row.heading}
                </span>
                <Badge
                  className="h-4 px-1.5 text-2xs font-medium"
                  variant={DIFF_STATUS_VARIANT[row.status]}
                >
                  {translate(`status.${row.status}`)}
                </Badge>
              </div>
              {row.status === 'changed' ? (
                <div className="grid grid-cols-1 gap-1.5 text-xs sm:grid-cols-2">
                  <div className="space-y-0.5 rounded bg-destructive/10 p-1.5">
                    <p className="text-2xs font-medium text-muted-foreground">
                      {translate('before')}
                    </p>
                    <p className="whitespace-pre-wrap break-words text-foreground/80 line-through">
                      {row.before}
                    </p>
                  </div>
                  <div className="space-y-0.5 rounded bg-success/10 p-1.5">
                    <p className="text-2xs font-medium text-muted-foreground">
                      {translate('after')}
                    </p>
                    <p className="whitespace-pre-wrap break-words text-foreground">
                      {row.after}
                    </p>
                  </div>
                </div>
              ) : row.status === 'added' ? (
                <p className="whitespace-pre-wrap break-words rounded bg-success/10 p-1.5 text-xs text-foreground">
                  {row.after}
                </p>
              ) : row.status === 'removed' ? (
                <p className="whitespace-pre-wrap break-words rounded bg-destructive/10 p-1.5 text-xs text-foreground/80 line-through">
                  {row.before}
                </p>
              ) : (
                <p className="whitespace-pre-wrap break-words text-xs text-muted-foreground">
                  {row.after ?? row.before}
                </p>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
