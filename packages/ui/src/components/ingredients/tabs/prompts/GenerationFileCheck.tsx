'use client';

import type { GenerationFileCheckProps } from '@genfeedai/props/ui/generation-setup/generation-harness.props';
import { Badge } from '@ui/primitives/badge';
import { useTranslations } from 'next-intl';

const STATE_VARIANT = {
  failed: 'warning',
  passed: 'success',
  skipped: 'secondary',
  unavailable: 'secondary',
} as const;

/**
 * What the check on the finished file found: one line per problem. It never
 * changed the file, so a problem is a warning and not an error.
 */
export default function GenerationFileCheck({
  verdict,
}: GenerationFileCheckProps) {
  const translate = useTranslations('ui.generationHarness.fileCheck');
  const problems = verdict.checks.filter((check) => check.passed === false);

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs font-medium text-muted-foreground">
          {translate('title')}
        </p>
        <Badge variant={STATE_VARIANT[verdict.state]}>
          {translate(`state.${verdict.state}`)}
        </Badge>
      </div>
      {problems.length > 0 ? (
        <ul className="space-y-1 text-sm">
          {problems.map((check) => (
            <li key={check.code}>{translate(`problem.${check.code}`)}</li>
          ))}
        </ul>
      ) : null}
      {verdict.state === 'passed' ? null : (
        <p className="text-xs text-muted-foreground">
          {translate(`hint.${verdict.state}`)}
        </p>
      )}
    </div>
  );
}
