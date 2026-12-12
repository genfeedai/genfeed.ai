import { CardTone } from '@genfeedai/contracts';
import Card from '@ui/card/Card';
import { InlineMessage } from '@ui/primitives/inline-message';
import { MetaLine } from '@ui/typography/meta-line';
import { AlertTriangle } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import type { WorkspaceTranslate } from '@/props/workspace/workspace-task.props';
import type { getTaskContinuityQa } from './workspace-task.helpers';

type ContinuityQa = NonNullable<ReturnType<typeof getTaskContinuityQa>>;

function formatConfidence(
  confidence: number | null,
  translate: WorkspaceTranslate,
): string {
  return confidence === null
    ? translate('inspector.notAssessed')
    : translate('inspector.confidencePercent', {
        percent: Math.round(confidence * 100),
      });
}

/** The visual continuity QA of a video task: drift findings and evidence per clip. */
export function WorkspaceTaskContinuityQaCard({
  continuityQa,
}: {
  continuityQa: ContinuityQa;
}) {
  const translate = useTranslations('pages.workspaceOverview');

  return (
    <Card
      label={translate('inspector.labels.visualContinuityQa')}
      tone={CardTone.WARNING}
    >
      <div className="flex flex-col gap-3 text-sm text-foreground/80">
        <p className="flex items-center gap-2 font-semibold">
          <MetaLine
            isInline
            items={[
              <>
                {continuityQa.summary.driftClipCount > 0 ? (
                  <AlertTriangle className="size-4 text-warning" />
                ) : null}
                {continuityQa.status.replace('_', ' ')}
              </>,
              translate('inspector.driftFindings', {
                count: continuityQa.summary.driftClipCount,
              }),
            ]}
          />
        </p>
        {continuityQa.skipReason ? (
          <p className="text-foreground/60">
            {translate('inspector.assessmentSkipped', {
              reason: continuityQa.skipReason.replaceAll('_', ' '),
            })}
          </p>
        ) : null}
        {continuityQa.clips.map((clip) => (
          <div
            key={clip.clipId}
            className="space-y-1 rounded-md border border-border/70 p-3"
          >
            <p className="font-semibold">
              {translate('inspector.clipNumber', {
                number: clip.clipIndex + 1,
              })}
            </p>
            <p>
              {translate('inspector.characterConfidence', {
                confidence: formatConfidence(
                  clip.character.confidence,
                  translate,
                ),
                verdict: clip.character.verdict,
              })}
            </p>
            <p>
              {translate('inspector.outfitConfidence', {
                confidence: formatConfidence(clip.outfit.confidence, translate),
                verdict: clip.outfit.verdict,
              })}
            </p>
            <p>
              {translate('inspector.productConfidence', {
                confidence: formatConfidence(
                  clip.product.confidence,
                  translate,
                ),
                verdict: clip.product.verdict,
              })}
            </p>
            {clip.errors.map((error) => (
              <InlineMessage
                key={`${clip.clipId}-${error.code}`}
                role="none"
                tone="warning"
              >
                {error.message}
              </InlineMessage>
            ))}
            {clip.evidenceFrames.map((frame, index) => (
              <Link
                key={frame.url}
                href={frame.url}
                target="_blank"
                rel="noreferrer"
                className="mr-3 inline-block underline underline-offset-2"
              >
                {translate('inspector.evidenceFrame', {
                  number: index + 1,
                })}
              </Link>
            ))}
          </div>
        ))}
      </div>
    </Card>
  );
}
