'use client';

import { ContextSidebarPanel } from '@contexts/ui/context-sidebar-context';
import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import type { PromptCatalogPrompt } from '@genfeedai/contracts/constants/prompt-catalog.constant';
import { Button } from '@ui/primitives/button';
import {
  DefinitionDetail,
  DefinitionList,
  DefinitionRow,
  DefinitionTerm,
} from '@ui/primitives/definition-list';
import { Pre } from '@ui/primitives/pre';
import Image from 'next/image';
import { useTranslations } from 'next-intl';
import {
  libraryPromptMediaKey,
  libraryPromptTitle,
  libraryPromptValueLabel,
  libraryPromptValueNames,
} from './library-prompt.util';
import { useLibraryPromptKind } from './use-library-prompt-kind';

interface LibraryPromptDetailsPanelProps {
  onClose: () => void;
  onUse?: (prompt: PromptCatalogPrompt) => void;
  prompt: PromptCatalogPrompt | null;
}

/** A prompt's picture, description and text in the right context sidebar. */
export default function LibraryPromptDetailsPanel({
  onClose,
  onUse,
  prompt,
}: LibraryPromptDetailsPanelProps) {
  const translate = useTranslations('pages.library.prompts');
  const kindLabel = useLibraryPromptKind();

  if (!prompt) {
    return (
      <ContextSidebarPanel onClose={onClose} selection={null}>
        {null}
      </ContextSidebarPanel>
    );
  }

  const title = libraryPromptTitle(prompt);
  const valueNames = libraryPromptValueNames(prompt.text);

  return (
    <ContextSidebarPanel
      onClose={onClose}
      selection={{
        id: prompt.key,
        kind: 'template',
        origin: 'user',
        subtitle: kindLabel(prompt.mediaType),
        title,
      }}
    >
      <div
        className="flex flex-col gap-4 p-4"
        data-testid="library-prompt-details-panel"
      >
        {prompt.cover ? (
          <div className="relative aspect-[4/5] w-full overflow-hidden rounded-md">
            <Image
              alt={translate('exampleAlt', { title })}
              className="object-cover"
              fill
              sizes="400px"
              src={prompt.cover}
              unoptimized
            />
          </div>
        ) : null}
        <p className="text-sm text-foreground/80">{prompt.description}</p>
        <DefinitionList variant="properties">
          <DefinitionRow>
            <DefinitionTerm>{translate('details.source')}</DefinitionTerm>
            <DefinitionDetail>{translate('details.catalog')}</DefinitionDetail>
          </DefinitionRow>
          {prompt.mediaType ? (
            <DefinitionRow>
              <DefinitionTerm>{translate('details.makes')}</DefinitionTerm>
              <DefinitionDetail>
                {translate(`makes.${libraryPromptMediaKey(prompt.mediaType)}`)}
              </DefinitionDetail>
            </DefinitionRow>
          ) : null}
          {valueNames.length > 0 ? (
            <DefinitionRow>
              <DefinitionTerm>{translate('details.values')}</DefinitionTerm>
              <DefinitionDetail>
                {valueNames.map(libraryPromptValueLabel).join(', ')}
              </DefinitionDetail>
            </DefinitionRow>
          ) : null}
        </DefinitionList>
        <div className="flex flex-col gap-1">
          <p className="text-xs font-medium text-muted-foreground">
            {translate('details.prompt')}
          </p>
          <Pre className="max-h-56 overflow-y-auto rounded-md">
            {prompt.text}
          </Pre>
        </div>
        {onUse ? (
          <Button
            onClick={() => onUse(prompt)}
            size={ButtonSize.SM}
            variant={ButtonVariant.DEFAULT}
          >
            {translate('use')}
          </Button>
        ) : null}
      </div>
    </ContextSidebarPanel>
  );
}
