'use client';

import { modelCatalogHref } from '@data/model-credits';
import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import { normalizeSignupReferralCode } from '@genfeedai/helpers';
import { buildUntrustedAgentPromptHref } from '@genfeedai/utils/url/desktop-loop-url.util';
import type { ArticleGenerationBlockProps } from '@props/content/public-article.props';
import { EnvironmentService } from '@services/core/environment.service';
import VideoPlayer from '@ui/display/video-player/VideoPlayer';
import { Button } from '@ui/primitives/button';
import { MetaLine } from '@ui/typography/meta-line';
import { Text } from '@ui/typography/text';
import { copyText } from '@web-components/creator/copy-text';
import { Check, Copy, Sparkles } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import type { ArticleReferral } from './article-generations';
import { buildRecreatePrompt } from './article-generations';

const COPIED_RESET_MS = 2000;

/**
 * A generation inside an article: what it is, the model that made it, its
 * prompt (collapsed until the reader asks for all of it), and two ways to use
 * it: copy the prompt, or recreate it in Genfeed with the prompt filled in.
 */
export default function ArticleGenerationBlock({
  generation,
  referralCode,
}: ArticleGenerationBlockProps & ArticleReferral): React.ReactElement {
  const [isPromptOpen, setIsPromptOpen] = useState(false);
  const [isCopied, setIsCopied] = useState(false);
  const resetTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const recreatePrompt = buildRecreatePrompt(generation);
  const recreateUrl = recreatePrompt
    ? new URL(
        buildUntrustedAgentPromptHref(recreatePrompt),
        EnvironmentService.apps.app,
      )
    : null;
  const code = normalizeSignupReferralCode(referralCode);
  if (code) recreateUrl?.searchParams.set('ref', code);

  // use-effect-audit: ignore clears the copy-reset timer on unmount
  useEffect(() => {
    return () => clearTimeout(resetTimer.current);
  }, []);

  const handleCopy = async (): Promise<void> => {
    if (!generation.prompt) {
      return;
    }
    setIsCopied(await copyText(generation.prompt));
    clearTimeout(resetTimer.current);
    resetTimer.current = setTimeout(() => setIsCopied(false), COPIED_RESET_MS);
  };

  return (
    <figure className="not-prose my-10 border border-border bg-card">
      <div className="space-y-3 p-4 md:p-5">
        <Text as="p" size="sm" weight="semibold">
          <MetaLine
            isInline
            items={[
              <span key="label">{generation.label}</span>,
              generation.modelKey && generation.modelLabel ? (
                <Link
                  className="font-medium text-muted-foreground hover:text-primary"
                  href={modelCatalogHref(generation.modelKey)}
                  key="model"
                >
                  {generation.modelLabel}
                </Link>
              ) : null,
            ]}
          />
        </Text>
        {generation.description ? (
          <Text as="p" color="muted" size="sm">
            <span className="font-medium text-foreground">What it does: </span>
            {generation.description}
          </Text>
        ) : null}
        {generation.prompt ? (
          <div className="space-y-2">
            <Text
              as="p"
              className={
                isPromptOpen
                  ? 'whitespace-pre-line font-mono leading-5'
                  : 'line-clamp-3 whitespace-pre-line font-mono leading-5'
              }
              size="xs"
            >
              {generation.prompt}
            </Text>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                variant={ButtonVariant.GHOST}
                size={ButtonSize.XS}
                onClick={() => setIsPromptOpen((isOpen) => !isOpen)}
              >
                {isPromptOpen ? 'Show less' : 'See all'}
              </Button>
              <Button
                variant={ButtonVariant.SECONDARY}
                size={ButtonSize.XS}
                onClick={handleCopy}
              >
                {isCopied ? (
                  <Check className="size-3.5" aria-hidden="true" />
                ) : (
                  <Copy className="size-3.5" aria-hidden="true" />
                )}
                {isCopied ? 'Copied' : 'Copy prompt'}
              </Button>
              {recreateUrl ? (
                <Button
                  asChild
                  variant={ButtonVariant.DEFAULT}
                  size={ButtonSize.XS}
                  withWrapper={false}
                >
                  <a
                    href={recreateUrl.href}
                    rel="noopener noreferrer"
                    target="_blank"
                  >
                    <Sparkles className="size-3.5" aria-hidden="true" />
                    Recreate in Genfeed
                  </a>
                </Button>
              ) : null}
            </div>
          </div>
        ) : null}
      </div>
      {generation.kind === 'video' ? (
        <VideoPlayer
          src={generation.url}
          mediaProps={{
            width: generation.width,
            height: generation.height,
            preload: 'metadata',
          }}
          className="h-auto"
          mediaClassName="h-auto"
        />
      ) : (
        // biome-ignore lint/performance/noImgElement: generated media is served from signed URLs that next/image cannot optimize.
        <img
          alt={generation.description ?? generation.label}
          className="h-auto w-full"
          height={generation.height}
          loading="lazy"
          src={generation.url}
          width={generation.width}
        />
      )}
    </figure>
  );
}
