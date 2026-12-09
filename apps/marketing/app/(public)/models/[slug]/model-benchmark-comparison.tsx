'use client';

import { getAppSignUpUrl } from '@data/app-links';
import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import type { PublicModelDetail } from '@genfeedai/contracts/interfaces';
import type {
  ModelBenchmarkAnswer,
  ModelBenchmarkComparison,
  ModelBenchmarkSummary,
} from '@public/models/[slug]/model-benchmark-loader';
import { ClipboardService } from '@services/core/clipboard.service';
import { Badge } from '@ui/primitives/badge';
import { Button } from '@ui/primitives/button';
import { Label } from '@ui/primitives/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@ui/primitives/select';
import { ArrowRight, Check, Copy, ExternalLink, Share2 } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';

interface ModelBenchmarkComparisonProps {
  benchmark: ModelBenchmarkSummary;
  model: PublicModelDetail;
}

function buildComparisonShareUrl(
  model: PublicModelDetail,
  comparison: ModelBenchmarkComparison,
): string {
  const url = `https://genfeed.ai/models/${model.slug}`;
  const text = `${comparison.subject.label} vs ${comparison.opponent.label} on the exact same prompt ("${comparison.taskTitle}") — live pricing & multi-provider routing on Genfeed`;
  return `https://x.com/intent/tweet?text=${encodeURIComponent(text)}&url=${encodeURIComponent(url)}`;
}

function formatSettingsSummary(answer: ModelBenchmarkAnswer): string {
  const entries: string[] = [];
  if (answer.seed !== null) {
    entries.push(`seed ${answer.seed}`);
  }
  for (const [key, value] of Object.entries(answer.settings).slice(0, 3)) {
    entries.push(`${key}: ${String(value)}`);
  }
  return entries.join(' · ');
}

function MediaOutputFrame({
  answer,
  isWinner,
  medium,
  showModelLink,
}: {
  answer: ModelBenchmarkAnswer;
  isWinner: boolean;
  medium: 'image' | 'video';
  showModelLink: boolean;
}) {
  const settingsLine = formatSettingsSummary(answer);

  return (
    <div className="flex flex-col overflow-hidden rounded-lg border border-foreground/10 bg-foreground/5">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-foreground/10 px-4 py-3">
        <div className="flex flex-wrap items-center gap-2">
          {showModelLink && answer.modelSlug ? (
            <Link
              className="text-sm font-semibold text-foreground underline-offset-4 hover:underline"
              href={`/models/${answer.modelSlug}`}
            >
              {answer.label}
            </Link>
          ) : (
            <span className="text-sm font-semibold text-foreground">
              {answer.label}
            </span>
          )}
          {answer.isCompiled ? (
            <Badge variant="secondary">Genfeed compile</Badge>
          ) : null}
        </div>
        {isWinner ? <Badge>Judge pick</Badge> : null}
      </div>

      <div className="relative aspect-video w-full overflow-hidden bg-foreground/10">
        {medium === 'video' ? (
          <video
            aria-label={`${answer.label} generated video output`}
            className="h-full w-full object-cover"
            controls
            loop
            muted
            playsInline
            preload="metadata"
            src={answer.artifactUrl}
          />
        ) : (
          // biome-ignore lint/performance/noImgElement: external benchmark artifact URLs are arbitrary public hosts.
          <img
            alt={`${answer.label} benchmark output`}
            className="h-full w-full object-cover"
            loading="lazy"
            src={answer.artifactUrl}
          />
        )}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-xs text-foreground/60">
        <span>{answer.provider}</span>
        <span className="font-mono">{settingsLine || '-'}</span>
      </div>
    </div>
  );
}

export default function ModelBenchmarkComparisonSection({
  benchmark,
  model,
}: ModelBenchmarkComparisonProps) {
  const [selectedMatchId, setSelectedMatchId] = useState<string>(
    benchmark.comparisons[0]?.id ?? '',
  );
  const [selectedPromptId, setSelectedPromptId] = useState<string>(
    benchmark.prompts[0]?.id ?? '',
  );
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const activeComparison =
    benchmark.comparisons.find((item) => item.id === selectedMatchId) ??
    benchmark.comparisons[0];
  const activePrompt =
    benchmark.prompts.find((item) => item.id === selectedPromptId) ??
    benchmark.prompts[0];

  async function handleCopyPrompt(id: string, text: string) {
    const didCopy = await ClipboardService.getInstance().copyToClipboard(text);
    if (!didCopy) return;
    setCopiedId(id);
    setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 2000);
  }

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-baseline justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-base font-semibold text-foreground">
            {activeComparison
              ? 'Same-prompt benchmark comparisons'
              : 'Same-prompt benchmark prompts'}
          </h2>
          {benchmark.standing ? (
            <Badge variant="secondary">
              #{benchmark.standing.rank} ·{' '}
              {Math.round(benchmark.standing.rating)} Elo (
              {benchmark.standing.wins}-{benchmark.standing.losses})
            </Badge>
          ) : benchmark.isEntered ? (
            <Badge variant="outline">Entered in benchmark</Badge>
          ) : null}
        </div>
        <div className="flex flex-wrap items-center gap-4 text-xs text-foreground/60">
          <Link
            className="inline-flex items-center gap-1 underline-offset-4 hover:text-foreground hover:underline"
            href="/benchmark"
          >
            View full benchmark
            <ArrowRight className="size-3.5" />
          </Link>
          <a
            className="inline-flex items-center gap-1 underline-offset-4 hover:text-foreground hover:underline"
            href={benchmark.repoUrl}
            rel="noreferrer"
            target="_blank"
          >
            genfeedai/benchmark
            <ExternalLink className="size-3.5" />
          </a>
        </div>
      </div>

      {activeComparison ? (
        <div className="space-y-4 rounded-lg border border-foreground/10 p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2.5">
              <Label
                className="text-2xs font-medium uppercase tracking-label text-foreground/60"
                htmlFor="model-benchmark-comparison-select"
              >
                Comparison
              </Label>
              <Select
                onValueChange={setSelectedMatchId}
                value={activeComparison.id}
              >
                <SelectTrigger
                  aria-label="Select same-prompt comparison"
                  className="h-8 w-auto min-w-[220px] gap-2 text-xs"
                  id="model-benchmark-comparison-select"
                >
                  <SelectValue placeholder="Choose comparison" />
                </SelectTrigger>
                <SelectContent>
                  {benchmark.comparisons.map((comparison) => (
                    <SelectItem key={comparison.id} value={comparison.id}>
                      {comparison.taskTitle} · vs {comparison.opponent.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <Button
                onClick={() =>
                  handleCopyPrompt(activeComparison.id, activeComparison.prompt)
                }
                size={ButtonSize.SM}
                type="button"
                variant={ButtonVariant.GHOST}
              >
                {copiedId === activeComparison.id ? (
                  <>
                    <Check className="size-3.5" />
                    Copied prompt
                  </>
                ) : (
                  <>
                    <Copy className="size-3.5" />
                    Copy prompt
                  </>
                )}
              </Button>
              <Button
                asChild
                size={ButtonSize.SM}
                variant={ButtonVariant.SECONDARY}
              >
                <a
                  href={buildComparisonShareUrl(model, activeComparison)}
                  rel="noreferrer"
                  target="_blank"
                >
                  <Share2 className="size-3.5" />
                  Share comparison on X
                </a>
              </Button>
            </div>
          </div>

          <div className="rounded-md border border-foreground/10 bg-foreground/5 p-4">
            <div className="text-2xs font-medium uppercase tracking-label text-foreground/60">
              Shared prompt · {activeComparison.taskTitle}
            </div>
            <p className="mt-2 text-sm leading-relaxed text-foreground">
              {activeComparison.prompt}
            </p>
          </div>

          <div className="grid gap-4 md:grid-cols-2">
            <MediaOutputFrame
              answer={activeComparison.subject}
              isWinner={activeComparison.verdict === 'subject'}
              medium={activeComparison.medium}
              showModelLink={false}
            />
            <MediaOutputFrame
              answer={activeComparison.opponent}
              isWinner={activeComparison.verdict === 'opponent'}
              medium={activeComparison.medium}
              showModelLink
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-foreground/60">
            <span>
              Blind judge panel:{' '}
              {activeComparison.subjectVotes + activeComparison.opponentVotes >
              0
                ? `${activeComparison.subjectVotes}-${activeComparison.opponentVotes} votes`
                : 'Unjudged'}
            </span>
            <span>Match {activeComparison.id}</span>
          </div>
        </div>
      ) : activePrompt ? (
        <div className="space-y-4 rounded-lg border border-foreground/10 bg-foreground/5 p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2.5">
              <Label
                className="text-2xs font-medium uppercase tracking-label text-foreground/60"
                htmlFor="model-benchmark-prompt-select"
              >
                Benchmark task
              </Label>
              <Select
                onValueChange={setSelectedPromptId}
                value={activePrompt.id}
              >
                <SelectTrigger
                  aria-label="Select benchmark prompt"
                  className="h-8 w-auto min-w-[200px] gap-2 text-xs"
                  id="model-benchmark-prompt-select"
                >
                  <SelectValue placeholder="Choose prompt" />
                </SelectTrigger>
                <SelectContent>
                  {benchmark.prompts.map((item) => (
                    <SelectItem key={item.id} value={item.id}>
                      {item.title}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {activePrompt.isDraft ? (
                <Badge variant="outline">Season Two draft</Badge>
              ) : null}
              <Button
                onClick={() =>
                  handleCopyPrompt(activePrompt.id, activePrompt.prompt)
                }
                size={ButtonSize.SM}
                type="button"
                variant={ButtonVariant.GHOST}
              >
                {copiedId === activePrompt.id ? (
                  <>
                    <Check className="size-3.5" />
                    Copied prompt
                  </>
                ) : (
                  <>
                    <Copy className="size-3.5" />
                    Copy prompt
                  </>
                )}
              </Button>
              <Button
                asChild
                size={ButtonSize.SM}
                variant={ButtonVariant.SECONDARY}
              >
                <a href={getAppSignUpUrl()}>
                  Compare in Studio
                  <ArrowRight className="size-3.5" />
                </a>
              </Button>
            </div>
          </div>

          <p className="text-sm leading-relaxed text-foreground">
            {activePrompt.prompt}
          </p>

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-foreground/10 pt-3 text-xs text-foreground/60">
            <span>
              {activePrompt.aspectRatio}
              {activePrompt.durationSeconds
                ? ` · ${activePrompt.durationSeconds}s`
                : ''}
              {' · '}
              {activePrompt.rationale}
            </span>
            <span>
              No match recorded yet in {benchmark.seasonTitle ?? 'benchmark'} —
              outputs appear here automatically once judged.
            </span>
          </div>
        </div>
      ) : null}
    </section>
  );
}
