'use client';

import { APP_ROUTES } from '@genfeedai/contracts/constants';
import type { PromptCatalogPrompt } from '@genfeedai/contracts/constants/prompt-catalog.constant';
import { PROMPT_CATALOG_DATA } from '@genfeedai/contracts/constants/prompt-catalog.generated';
import { useOrgUrl } from '@hooks/navigation/use-org-url';
import Masonry from '@ui/display/masonry/Masonry';
import { SegmentedControl } from '@ui/primitives/segmented-control';
import { useTranslations } from 'next-intl';
import { useMemo } from 'react';
import PromptGalleryTile from '@/features/studio/prompt-gallery/PromptGalleryTile';
import { promptTextForBar } from '@/features/studio/prompt-gallery/prompt-gallery.util';
import { useAgentStartTechniques } from './use-agent-start-techniques';

const START_HERE_LIMIT = 8;
const START_HERE_PROMPTS: readonly PromptCatalogPrompt[] =
  PROMPT_CATALOG_DATA.filter((prompt) => Boolean(prompt.cover)).slice(
    0,
    START_HERE_LIMIT,
  );

interface AgentStartScreenProps {
  /** Sends a prompt to the Orchestrator as the first message. */
  onSend: (prompt: string) => void;
}

/**
 * What a new workspace's Orchestrator shows under its prompt: a switch to
 * Quick create, then Start here and Techniques as the same Masonry of the
 * shop's prompt tile. It leaves for good once there is a conversation.
 */
export function AgentStartScreen({ onSend }: AgentStartScreenProps) {
  const translate = useTranslations('common.agentWorkspace.start');
  const { href } = useOrgUrl();
  const techniques = useAgentStartTechniques(true);
  const techniquePrompts = useMemo<PromptCatalogPrompt[]>(
    () =>
      techniques.map((template) => ({
        description: template.description,
        key: template.id,
        label: template.name,
        text: template.description,
      })),
    [techniques],
  );
  const techniqueKind = translate('techniqueKind');

  return (
    <div
      className="flex w-full flex-col gap-8 px-4 pb-8 md:px-6"
      data-testid="agent-start-screen"
    >
      <SegmentedControl
        ariaLabel={translate('modeLabel')}
        className="mx-auto"
        options={[
          {
            href: href(APP_ROUTES.AGENT.ROOT),
            label: translate('modeAgent'),
            value: 'agent',
          },
          {
            href: href(APP_ROUTES.STUDIO.PLAYGROUND),
            label: translate('modeQuickCreate'),
            value: 'quick-create',
          },
        ]}
        type="link"
        value="agent"
      />

      <section
        aria-labelledby="agent-start-here"
        className="flex flex-col gap-3"
      >
        <h2
          className="text-sm font-semibold text-foreground"
          id="agent-start-here"
        >
          {translate('startHere')}
        </h2>
        <Masonry>
          {START_HERE_PROMPTS.map((prompt) => (
            <PromptGalleryTile
              isSelected={false}
              key={prompt.key}
              onUse={(chosen) => onSend(promptTextForBar(chosen.text, {}))}
              prompt={prompt}
            />
          ))}
        </Masonry>
      </section>

      {techniquePrompts.length > 0 ? (
        <section
          aria-labelledby="agent-start-techniques"
          className="flex flex-col gap-3"
        >
          <h2
            className="text-sm font-semibold text-foreground"
            id="agent-start-techniques"
          >
            {translate('techniques')}
          </h2>
          <Masonry>
            {techniquePrompts.map((prompt) => (
              <PromptGalleryTile
                isSelected={false}
                key={prompt.key}
                kindLabel={techniqueKind}
                onUse={(chosen) =>
                  onSend(translate('runTechnique', { name: chosen.label }))
                }
                prompt={prompt}
              />
            ))}
          </Masonry>
        </section>
      ) : null}
    </div>
  );
}
