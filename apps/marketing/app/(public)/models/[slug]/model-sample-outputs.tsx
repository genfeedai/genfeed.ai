'use client';

import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import type { PublicModelSampleOutput } from '@genfeedai/contracts/interfaces';
import { ClipboardService } from '@services/core/clipboard.service';
import { Badge } from '@ui/primitives/badge';
import { Button } from '@ui/primitives/button';
import { Check, Copy } from 'lucide-react';
import { useState } from 'react';

interface ModelSampleOutputsSectionProps {
  modelLabel: string;
  outputs: readonly PublicModelSampleOutput[];
}

function formatMeta(output: PublicModelSampleOutput): string | null {
  const parts: string[] = [];
  if (output.width && output.height) {
    parts.push(`${output.width}×${output.height}`);
  }
  if (output.duration) {
    parts.push(`${Math.round(output.duration)}s`);
  }
  return parts.length > 0 ? parts.join(' · ') : null;
}

export default function ModelSampleOutputsSection({
  modelLabel,
  outputs,
}: ModelSampleOutputsSectionProps) {
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const renderable = outputs.filter(
    (item): item is PublicModelSampleOutput & { cdnUrl: string } =>
      typeof item.cdnUrl === 'string' && item.cdnUrl.length > 0,
  );

  if (renderable.length === 0) {
    return null;
  }

  async function handleCopyPrompt(id: string, prompt: string) {
    const ok = await ClipboardService.getInstance().copyToClipboard(prompt);
    if (!ok) return;
    setCopiedId(id);
    setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 2000);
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
                  <video
                    aria-label={`${modelLabel} public video output`}
                    className="h-full w-full object-cover"
                    controls
                    loop
                    muted
                    playsInline
                    poster={item.thumbnailUrl ?? undefined}
                    preload="metadata"
                    src={item.cdnUrl}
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
                    {meta ? (
                      <span className="font-mono text-2xs tabular-nums text-foreground/60">
                        {meta}
                      </span>
                    ) : null}
                  </div>
                  {promptText ? (
                    <Button
                      onClick={() => handleCopyPrompt(item.id, promptText)}
                      size={ButtonSize.SM}
                      type="button"
                      variant={ButtonVariant.GHOST}
                    >
                      {copiedId === item.id ? (
                        <>
                          <Check className="size-3.5" />
                          Copied
                        </>
                      ) : (
                        <>
                          <Copy className="size-3.5" />
                          Prompt
                        </>
                      )}
                    </Button>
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
