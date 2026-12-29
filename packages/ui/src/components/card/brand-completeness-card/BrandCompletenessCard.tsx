'use client';

import { ButtonVariant, CardGap, CardPadding } from '@genfeedai/contracts';
import { APP_ROUTES } from '@genfeedai/contracts/constants';
import type {
  BrandCompletenessGroup,
  BrandForCompleteness,
} from '@genfeedai/helpers';
import { cn } from '@genfeedai/helpers/formatting/cn/cn.util';
import { useOrgUrl } from '@genfeedai/hooks/navigation/use-org-url';
import { useSettingsHref } from '@genfeedai/hooks/navigation/use-settings-href';
import { useBrandCompleteness } from '@genfeedai/hooks/utils/use-brand-completeness/use-brand-completeness';
import Card from '@ui/card/Card';
import { Button } from '@ui/primitives/button';
import { focusRingClassName } from '@ui/primitives/focus-ring';
import { Progress } from '@ui/primitives/progress';
import { Check, ChevronDown, ChevronRight } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useId, useState } from 'react';

interface BrandCompletenessCardProps {
  brand: BrandForCompleteness;
}

function GroupRow({
  group,
  href,
}: {
  group: BrandCompletenessGroup;
  href: (path: string) => string;
}) {
  const [isExpanded, setExpanded] = useState(false);
  const panelId = useId();
  const incompleteFields = group.fields.filter((f) => !f.isComplete);
  const isComplete = group.score === 100 || incompleteFields.length === 0;

  const rowContent = (
    <>
      {isComplete ? (
        <Check aria-hidden="true" className="size-3.5 shrink-0 text-success" />
      ) : (
        <ChevronDown
          aria-hidden="true"
          className={cn(
            'size-3.5 shrink-0 text-muted-foreground transition-transform duration-200',
            !isExpanded && '-rotate-90',
          )}
        />
      )}
      <span
        className={cn(
          'flex-1 text-xs',
          isComplete ? 'text-muted-foreground line-through' : 'text-foreground',
        )}
      >
        {group.label}
      </span>
      <div className="flex items-center gap-2">
        <Progress
          aria-label={group.label}
          className="w-10"
          size="xs"
          tone="neutral"
          value={group.score}
        />
        <span className="w-7 text-right text-2xs font-medium text-muted-foreground tabular-nums">
          {group.score}%
        </span>
      </div>
    </>
  );

  if (isComplete) {
    return (
      <div className="flex w-full items-center gap-2.5 px-2 py-1.5 text-left">
        {rowContent}
      </div>
    );
  }

  return (
    <div>
      <Button
        aria-controls={panelId}
        aria-expanded={isExpanded}
        textTransform="none"
        type="button"
        variant={ButtonVariant.UNSTYLED}
        withWrapper={false}
        onClick={() => setExpanded((prev) => !prev)}
        className={cn(
          'flex w-full items-center gap-2.5 rounded-sm px-2 py-1.5 text-left transition-colors duration-150 hover:bg-foreground/5',
          focusRingClassName,
        )}
      >
        {rowContent}
      </Button>

      {isExpanded ? (
        <div id={panelId} className="ml-6 flex flex-col gap-0.5 pb-1">
          {incompleteFields.map((field) => (
            <Link
              key={field.key}
              href={href(field.href)}
              className={cn(
                'flex items-center gap-2 rounded-sm px-2 py-1 text-2xs text-muted-foreground transition-colors duration-150 hover:bg-foreground/5 hover:text-foreground',
                focusRingClassName,
              )}
            >
              <ChevronRight
                aria-hidden="true"
                className="size-3.5 shrink-0 text-muted-foreground"
              />
              {field.label}
            </Link>
          ))}
        </div>
      ) : null}
    </div>
  );
}

export default function BrandCompletenessCard({
  brand,
}: BrandCompletenessCardProps) {
  const translate = useTranslations('ui.brandCompleteness');
  const headingId = useId();
  const result = useBrandCompleteness(brand);
  const { href } = useOrgUrl();
  const settingsHref = useSettingsHref();

  if (!result || result.overallScore === 100) {
    return null;
  }

  const hasInterviewableGaps = result.groups.some(
    (g) => g.key !== 'visual' && g.fields.some((f) => !f.isComplete),
  );

  return (
    <Card
      padding={CardPadding.SM}
      gap={CardGap.NONE}
      data-testid="brand-completeness-card"
    >
      {/* Header */}
      <div className="mb-2 flex items-center justify-between">
        <h3 id={headingId} className="text-2xs font-semibold text-foreground">
          {translate('title')}
        </h3>
        <span className="text-2xs font-medium text-muted-foreground tabular-nums">
          {result.overallScore}%
        </span>
      </div>

      {/* Progress bar */}
      <Progress
        aria-labelledby={headingId}
        className="mb-3"
        size="xs"
        tone="neutral"
        value={result.overallScore}
      />

      {/* Groups */}
      <div className="flex flex-col gap-0.5">
        {result.groups.map((group) => (
          <GroupRow key={group.key} group={group} href={href} />
        ))}
      </div>

      {/* Hint */}
      <p className="mt-3 text-2xs leading-relaxed text-muted-foreground">
        {translate('hint')}
      </p>

      {/* Interview me shortcut — only shown when there are interviewable gaps */}
      {hasInterviewableGaps ? (
        <div className="mt-2 border-t border-border pt-2">
          <Button
            asChild
            className={cn(
              'inline-flex rounded-sm text-2xs text-primary transition-colors duration-150 hover:underline',
              focusRingClassName,
            )}
            textTransform="none"
            variant={ButtonVariant.UNSTYLED}
            withWrapper={false}
          >
            <Link href={settingsHref(APP_ROUTES.SETTINGS.BRAND_KIT_SETUP)}>
              {translate('interviewCta')}
            </Link>
          </Button>
        </div>
      ) : null}
    </Card>
  );
}
