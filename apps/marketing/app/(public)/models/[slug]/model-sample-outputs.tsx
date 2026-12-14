'use client';

import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import type { PublicModelSampleOutput } from '@genfeedai/contracts/interfaces';
import { CopyButton } from '@ui/buttons/CopyButton';
import VideoPlayer from '@ui/display/video-player/VideoPlayer';
import { Badge } from '@ui/primitives/badge';
import { MetaLine } from '@ui/typography/meta-line';

interface ModelSampleOutputsSectionProps {
  modelLabel: string;
  outputs: readonly PublicModelSampleOutput[];
}

function formatMeta(output: PublicModelSampleOutput): string[] {
  const parts: string[] = [];
  if (output.width && output.height) {
    parts.push(`${output.width}×${output.height}`);
  }
  if (output.duration) {
    parts.push(`${Math.round(output.duration)}s`);
  }
  return parts;
}

export default function ModelSampleOutputsSection({
  modelLabel,
  outputs,
}: ModelSampleOutputsSectionProps) {
  const renderable = outputs.filter(
    (item): item is PublicModelSampleOutput & { cdnUrl: string } =>
      typeof item.cdnUrl === 'string' && item.cdnUrl.length > 0,
  );

  if (renderable.length === 0) {
    return null;
  }

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-base font-semibold text-foreground">
          Public generated outputs
        </h2>
        <span className="text-xs text-foreground/60">
          {renderable.length} public{' '}
          {renderable.length === 1 ? 'generation' : 'generations'} made with{' '}
          {modelLabel}
        </span>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {renderable.map((item) => {
          const meta = formatMeta(item);
          const promptText = item.prompt;
          return (
            <article
              className="flex flex-col overflow-hidden rounded-lg border border-foreground/10 bg-foreground/5"
              key={item.id}
            >
              <div className="relative aspect-square w-full overflow-hidden bg-foreground/10">
                {item.category === 'VIDEO' ? (
                  <VideoPlayer
                    ariaLabel={`${modelLabel} public video output`}
                    src={item.cdnUrl}
                    mediaProps={{
                      poster: item.thumbnailUrl ?? undefined,
                      preload: 'metadata',
                      loop: true,
                      muted: true,
                    }}
                    mediaClassName="object-cover"
                  />
                ) : (
                  // biome-ignore lint/performance/noImgElement: public CDN media URLs vary by deployment host.
                  <img
                    alt={
                      promptText
                        ? `${modelLabel} output: ${promptText.slice(0, 120)}`
                        : `${modelLabel} public output`
                    }
                    className="h-full w-full object-cover"
                    loading="lazy"
                    src={item.thumbnailUrl ?? item.cdnUrl}
                  />
                )}
              </div>

              <div className="flex flex-1 flex-col justify-between gap-3 p-4">
                {promptText ? (
                  <p className="line-clamp-3 text-xs leading-relaxed text-foreground/80">
                    {promptText}
                  </p>
                ) : (
                  <p className="text-xs text-foreground/50">
                    Public generation
                  </p>
                )}

                <div className="flex items-center justify-between gap-2 border-t border-foreground/10 pt-2.5">
                  <div className="flex items-center gap-2">
                    <Badge variant="outline">
                      {item.category === 'VIDEO' ? 'Video' : 'Image'}
                    </Badge>
                    <MetaLine
                      className="font-mono tabular-nums"
                      items={meta}
                      size="2xs"
                    />
                  </div>
                  {promptText ? (
                    <CopyButton
                      label="Prompt"
                      showLabel
                      size={ButtonSize.SM}
                      value={promptText}
                      variant={ButtonVariant.GHOST}
                    />
                  ) : null}
                </div>
              </div>
            </article>
          );
        })}
      </div>
    </section>
  );
}
