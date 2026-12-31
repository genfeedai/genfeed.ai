'use client';

import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import ScoreGauge, {
  type ScoreGaugeTone,
} from '@ui/display/score-gauge/ScoreGauge';
import { Badge } from '@ui/primitives/badge';
import { Button } from '@ui/primitives/button';
import { InlineMessage } from '@ui/primitives/inline-message';
import { type ReactElement, type ReactNode, useState } from 'react';

/** How many fixes show beside the gauge; the rest belong in the details. */
export const MAX_CHECK_FIXES = 2;

export interface CheckRowProps {
  /** Runs the check, or runs it again. Absent where it cannot run. */
  action?: {
    isDisabled?: boolean;
    label: string;
    onClick: () => void;
  };
  /** The full breakdown, opened in place. */
  details?: ReactNode;
  detailsLabel: string;
  /** What the check rates; shown until there is a score. */
  description: string;
  /** What to improve, most useful first. */
  fixes?: readonly string[];
  name: string;
  /** Why the check cannot run, or that it failed. */
  notice?: string;
  rating?: string;
  score: number | null;
  /** Replaces the action inside an empty gauge: running, failed or not run. */
  status?: string;
  testId: string;
  tone: ScoreGaugeTone;
}

function TextLink({
  isDisabled,
  isExpanded,
  label,
  name,
  onClick,
}: {
  isDisabled?: boolean;
  isExpanded?: boolean;
  label: string;
  name: string;
  onClick: () => void;
}): ReactElement {
  return (
    <Button
      aria-expanded={isExpanded}
      ariaLabel={`${name}: ${label}`}
      isDisabled={isDisabled}
      label={label}
      onClick={onClick}
      size={ButtonSize.INLINE}
      textTransform="none"
      variant={ButtonVariant.LINK}
      withWrapper={false}
    />
  );
}

/**
 * One check on its own line: a gauge, and beside it what the check rates or,
 * once it has a score, what to fix first.
 */
export default function CheckRow({
  action,
  description,
  details,
  detailsLabel,
  fixes = [],
  name,
  notice,
  rating,
  score,
  status,
  testId,
  tone,
}: CheckRowProps): ReactElement {
  const [isDetailsOpen, setIsDetailsOpen] = useState(false);
  const hasScore = score !== null;
  const actionLink = action ? <TextLink {...action} name={name} /> : null;

  return (
    <section
      aria-label={name}
      className="flex flex-col gap-4 border-b border-border py-4 last:border-b-0"
      data-testid={testId}
    >
      <div className="flex items-start gap-5">
        <ScoreGauge label={name} score={score} tone={tone}>
          {status ? (
            <InlineMessage as="span" size="xs" tone="muted">
              {status}
            </InlineMessage>
          ) : (
            actionLink
          )}
        </ScoreGauge>
        <div className="flex min-w-0 flex-1 flex-col gap-1.5">
          <div className="flex items-baseline justify-between gap-3">
            <h3 className="text-sm font-medium">{name}</h3>
            {hasScore && rating ? (
              <Badge shape="text" variant={tone}>
                {rating}
              </Badge>
            ) : null}
          </div>
          {hasScore && fixes.length > 0 ? (
            <ul className="flex flex-col gap-1 text-xs leading-relaxed text-foreground">
              {fixes.slice(0, MAX_CHECK_FIXES).map((fix) => (
                <li key={fix}>{fix}</li>
              ))}
            </ul>
          ) : (
            <p className="text-xs leading-relaxed text-muted-foreground">
              {description}
            </p>
          )}
          {notice ? (
            <InlineMessage size="xs" tone="warning">
              {notice}
            </InlineMessage>
          ) : null}
          {hasScore ? (
            <div className="flex items-center gap-4 pt-1">
              {details ? (
                <TextLink
                  isExpanded={isDetailsOpen}
                  label={detailsLabel}
                  name={name}
                  onClick={() => setIsDetailsOpen((isOpen) => !isOpen)}
                />
              ) : null}
              {status ? (
                <span className="text-xs text-muted-foreground">{status}</span>
              ) : action ? (
                <TextLink {...action} name={name} />
              ) : null}
            </div>
          ) : null}
        </div>
      </div>
      {isDetailsOpen ? details : null}
    </section>
  );
}
