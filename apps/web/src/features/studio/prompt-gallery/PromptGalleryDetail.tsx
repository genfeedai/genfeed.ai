'use client';

import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import type { PromptCatalogPrompt } from '@genfeedai/contracts/constants/prompt-catalog.constant';
import { cn } from '@genfeedai/helpers/formatting/cn/cn.util';
import { CopyButton } from '@ui/buttons/CopyButton';
import VideoPlayer from '@ui/display/video-player/VideoPlayer';
import { Button } from '@ui/primitives/button';
import { Pre } from '@ui/primitives/pre';
import { MetaLine } from '@ui/typography/meta-line';
import { ChevronLeft } from 'lucide-react';
import Image from 'next/image';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { promptGalleryTitle } from './prompt-gallery.util';
import { usePromptGalleryKind } from './use-prompt-gallery-kind';

interface PromptGalleryDetailProps {
  onBack: () => void;
  onUse: (prompt: PromptCatalogPrompt) => void;
  prompt: PromptCatalogPrompt;
}

/**
 * One prompt in full: its real outputs on the left, its text on the right so
 * it can be copied and used anywhere, or put in the prompt bar.
 */
export default function PromptGalleryDetail({
  onBack,
  onUse,
  prompt,
}: PromptGalleryDetailProps) {
  const translate = useTranslations('pages.studioPlayground.promptGallery');
  const kindLabel = usePromptGalleryKind();
  const title = promptGalleryTitle(prompt);
  const outputs = prompt.examples ?? [];
  const [outputIndex, setOutputIndex] = useState(0);
  const output = outputs[outputIndex];

  return (
    <div
      className="flex min-h-0 flex-col gap-4"
      data-testid="prompt-gallery-detail"
    >
      <div>
        <Button
          icon={<ChevronLeft aria-hidden="true" className="size-3.5" />}
          label={translate('back')}
          onClick={onBack}
          size={ButtonSize.SM}
          textTransform="none"
          variant={ButtonVariant.GHOST}
        />
      </div>
      <div className="grid min-h-0 gap-6 md:grid-cols-2">
        <div className="flex flex-col gap-3">
          {output?.mediaType === 'video' ? (
            <div className="aspect-video max-h-[50vh] w-full overflow-hidden rounded-card bg-muted">
              <VideoPlayer
                ariaLabel={output.alt}
                className="size-full"
                config={{
                  autoPlay: false,
                  controls: true,
                  loop: true,
                  muted: true,
                  playsInline: true,
                  preload: 'metadata',
                }}
                key={output.url}
                src={output.url}
                thumbnail={output.posterUrl}
              />
            </div>
          ) : (
            <div className="relative aspect-square max-h-[50vh] w-full overflow-hidden rounded-card bg-muted">
              <Image
                alt={output?.alt ?? translate('exampleAlt', { title })}
                className="object-contain"
                fill
                key={output?.url ?? 'cover'}
                sizes="(min-width: 768px) 45vw, 100vw"
                src={output?.url ?? prompt.cover ?? ''}
                unoptimized
              />
            </div>
          )}
          {outputs.length > 1 ? (
            <div className="grid grid-cols-3 gap-2">
              {outputs.map((example, index) => (
                <Button
                  ariaLabel={example.alt}
                  aria-pressed={index === outputIndex}
                  className="aspect-square h-auto w-full p-0"
                  key={example.url}
                  onClick={() => setOutputIndex(index)}
                  variant={ButtonVariant.UNSTYLED}
                >
                  <span
                    className={cn(
                      'relative block size-full overflow-hidden rounded-md',
                      index === outputIndex && 'ring-2 ring-primary',
                    )}
                  >
                    <Image
                      alt=""
                      className="object-cover"
                      fill
                      sizes="12vw"
                      src={example.posterUrl ?? example.url}
                      unoptimized
                    />
                  </span>
                </Button>
              ))}
            </div>
          ) : null}
        </div>
        <div className="flex min-w-0 flex-col gap-4">
          <div>
            <h2 className="text-lg font-semibold">{title}</h2>
            <MetaLine
              as="p"
              className="mt-1"
              size="sm"
              items={[kindLabel(prompt.mediaType), prompt.description]}
            />
          </div>
          <div className="flex flex-col gap-2">
            <div className="flex items-center justify-between">
              <p className="text-xs font-medium text-muted-foreground">
                {translate('prompt')}
              </p>
              <CopyButton
                copiedLabel={translate('copied')}
                label={translate('copy')}
                value={prompt.text}
              />
            </div>
            <Pre
              className="max-h-[48vh] select-text overflow-y-auto rounded-md"
              data-testid="prompt-gallery-text"
              size="md"
            >
              {prompt.text}
            </Pre>
          </div>
          <div>
            <Button
              onClick={() => onUse(prompt)}
              size={ButtonSize.SM}
              textTransform="none"
              variant={ButtonVariant.DEFAULT}
            >
              {translate('useInPromptBar')}
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
