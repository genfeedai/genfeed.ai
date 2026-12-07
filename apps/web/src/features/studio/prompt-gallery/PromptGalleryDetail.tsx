'use client';

import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import type { PromptCatalogPrompt } from '@genfeedai/contracts/constants/prompt-catalog.constant';
import { cn } from '@genfeedai/helpers/formatting/cn/cn.util';
import { CopyButton } from '@ui/buttons/CopyButton';
import { Button } from '@ui/primitives/button';
import { Pre } from '@ui/primitives/pre';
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
            <video
              aria-label={output.alt}
              className="max-h-[50vh] w-full rounded-card bg-muted object-contain"
              controls
              key={output.url}
              loop
              muted
              poster={output.posterUrl}
              src={output.url}
            />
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
                <button
                  aria-label={example.alt}
                  aria-pressed={index === outputIndex}
                  className={cn(
                    'relative aspect-square overflow-hidden rounded-md',
                    index === outputIndex && 'ring-2 ring-primary',
                  )}
                  key={example.url}
                  onClick={() => setOutputIndex(index)}
                  type="button"
                >
                  <Image
                    alt=""
                    className="object-cover"
                    fill
                    sizes="12vw"
                    src={example.posterUrl ?? example.url}
                    unoptimized
                  />
                </button>
              ))}
            </div>
          ) : null}
        </div>
        <div className="flex min-w-0 flex-col gap-4">
          <div>
            <h2 className="text-lg font-semibold">{title}</h2>
            <p className="mt-1 text-sm text-muted-foreground">
              {kindLabel(prompt.mediaType)} · {prompt.description}
            </p>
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
