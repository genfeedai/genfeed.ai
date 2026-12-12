'use client';

import { CardGap, CardPadding, CardVariant } from '@genfeedai/contracts';
import type {
  ICreativePattern,
  PatternType,
} from '@genfeedai/contracts/interfaces';
import Card from '@ui/card/Card';
import { Badge } from '@ui/primitives/badge';
import { Progress } from '@ui/primitives/progress';
import { SimpleTooltip } from '@ui/primitives/tooltip';
import { useTranslations } from 'next-intl';
import UsePatternButton from '@/features/analytics/performance-lab/UsePatternButton';
import type {
  PatternCardProps,
  PatternTypeVariantMap,
  ScoreBarProps,
} from '@/props/analytics/performance-lab.props';

const PATTERN_TYPE_VARIANT: PatternTypeVariantMap = {
  caption_formula: 'default',
  content_structure: 'warning',
  cta_formula: 'success',
  hook_formula: 'info',
  visual_style: 'default',
};

const PATTERN_TYPE_LABEL: Record<PatternType, string> = {
  caption_formula: 'Caption Formula',
  content_structure: 'Content Structure',
  cta_formula: 'CTA Formula',
  hook_formula: 'Hook Formula',
  visual_style: 'Visual Style',
};

const SOURCE_LABEL: Record<ICreativePattern['source'], string> = {
  ad: 'Ad',
  both: 'Ad + Organic',
  organic: 'Organic',
};

function ScoreBar({ score }: ScoreBarProps) {
  const translate = useTranslations('pages.analytics.performanceLab');

  const clampedScore = Math.min(100, Math.max(0, score));
  const tone =
    clampedScore >= 75
      ? 'success'
      : clampedScore >= 50
        ? 'info'
        : clampedScore >= 25
          ? 'warning'
          : 'destructive';

  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between">
        <span className="text-2xs text-foreground/50 uppercase tracking-label">
          {translate('avgScore')}
        </span>
        <span className="text-xs font-mono font-medium text-foreground/80">
          {clampedScore}
        </span>
      </div>
      <Progress
        aria-label={`Avg Score ${clampedScore}`}
        size="xs"
        tone={tone}
        value={clampedScore}
      />
    </div>
  );
}

export default function PatternCard({ pattern }: PatternCardProps) {
  const translate = useTranslations('pages.analytics.performanceLab');

  const typeVariant = PATTERN_TYPE_VARIANT[pattern.patternType];
  const typeLabel = PATTERN_TYPE_LABEL[pattern.patternType];
  const sourceLabel = SOURCE_LABEL[pattern.source];
  const previewExamples = pattern.examples.slice(0, 3);

  return (
    <Card gap={CardGap.LG} variant={CardVariant.BORDERED}>
      {/* Header row: type badge + source badge + sample size */}
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className="flex items-center gap-2">
          <Badge variant={typeVariant}>{typeLabel}</Badge>
          <Badge variant="secondary">{sourceLabel}</Badge>
        </div>
        <span className="text-2xs text-muted-foreground font-mono">
          {translate('sampleSize', { count: pattern.sampleSize })}
        </span>
      </div>

      {/* Label */}
      <div>
        <h3 className="text-sm font-semibold leading-snug text-foreground">
          {pattern.label}
        </h3>
        {pattern.description && (
          <p className="mt-1 text-xs text-foreground/50 leading-relaxed">
            {pattern.description}
          </p>
        )}
      </div>

      {/* Formula block */}
      <Card padding={CardPadding.SM} variant={CardVariant.INSET}>
        <p className="text-xs font-mono text-foreground/70 leading-relaxed break-words">
          {pattern.formula}
        </p>
      </Card>

      {/* Score bar */}
      <ScoreBar score={pattern.avgPerformanceScore} />

      {/* Example texts */}
      {previewExamples.length > 0 && (
        <div className="space-y-1.5">
          <span className="text-2xs text-muted-foreground uppercase tracking-label">
            {translate('examples')}
          </span>
          <ul className="space-y-1">
            {previewExamples.map((example) => (
              <SimpleTooltip
                key={`${example.platform}-${example.text}`}
                label={example.text}
              >
                <li className="text-xs text-foreground/60 truncate">
                  {example.text}
                </li>
              </SimpleTooltip>
            ))}
          </ul>
        </div>
      )}

      {/* Action */}
      <div className="pt-1 border-t border-border">
        <UsePatternButton pattern={pattern} />
      </div>
    </Card>
  );
}
