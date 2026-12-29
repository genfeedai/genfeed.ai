'use client';

import { PROMPT_CATALOG_DATA } from '@genfeedai/contracts/constants/prompt-catalog.generated';
import type { PromptBarSuggestionItem } from '@genfeedai/props/prompt-bars/prompt-bar-suggestion-item.props';
import { SegmentedControl } from '@ui/primitives/segmented-control';
import { Skeleton } from '@ui/primitives/skeleton';
import PromptBarSuggestions from '@ui/prompt-bars/components/suggestions/PromptBarSuggestions';
import { usePathname } from 'next/navigation';
import { useTranslations } from 'next-intl';
import type { AgentStartScreenViewProps } from '@/features/agents/props/agent-start-screen.props';

const START_HERE_LIMIT = 8;
/**
 * Catalog prompts that work as a plain first message: the ad prompts need a
 * script and the photo edits need an attached photo.
 */
const SAMPLE_PROMPT_KEYS: ReadonlySet<string> = new Set([
  'studio-animation',
  'studio-banner',
  'studio-dance',
  'studio-meme',
  'studio-profile-picture',
  'studio-youtube-thumbnail',
]);
const SAMPLE_SUGGESTIONS: readonly PromptBarSuggestionItem[] =
  PROMPT_CATALOG_DATA.filter(({ key }) => SAMPLE_PROMPT_KEYS.has(key)).map(
    ({ cover, key, text }) => ({
      id: key,
      label: text,
      prompt: text,
      thumbnailUrl: cover,
    }),
  );

const NO_SUGGESTIONS: readonly PromptBarSuggestionItem[] = [];

/**
 * What an empty conversation shows under its prompt: a switch to Quick create,
 * then Start here (the brand's own suggestions, then samples) and Techniques,
 * each a picture of what the prompt makes. It reads no account data, so it is
 * the same signed out.
 */
export function AgentStartScreenView({
  brandSuggestions = NO_SUGGESTIONS,
  isLoading = false,
  onSend,
  quickCreateHref,
  techniques,
}: AgentStartScreenViewProps) {
  const translate = useTranslations('common.agentWorkspace.start');
  const pathname = usePathname();
  const startHere = [...brandSuggestions, ...SAMPLE_SUGGESTIONS].slice(
    0,
    START_HERE_LIMIT,
  );
  const techniqueSuggestions = techniques.map(({ pictureUrl, template }) => ({
    description: template.description,
    id: template.id,
    label: template.name,
    prompt: translate('runTechnique', { name: template.name }),
    thumbnailUrl: pictureUrl,
  }));
  const send = ({ prompt }: PromptBarSuggestionItem) => onSend(prompt);

  return (
    <div
      className="flex w-full flex-col gap-8 px-4 pb-8 md:px-6"
      data-testid="agent-start-screen"
    >
      <SegmentedControl
        ariaLabel={translate('modeLabel')}
        className="mx-auto"
        options={[
          { href: pathname, label: translate('modeAgent'), value: 'agent' },
          {
            href: quickCreateHref,
            label: translate('modeQuickCreate'),
            value: 'quick-create',
          },
        ]}
        type="link"
        value="agent"
      />

      <section
        aria-busy={isLoading}
        aria-labelledby="agent-start-here"
        className="flex flex-col gap-3"
      >
        <h2
          className="text-sm font-semibold text-foreground"
          id="agent-start-here"
        >
          {translate('startHere')}
        </h2>
        {isLoading ? (
          // Held until the brand's pictures are in, so no card moves under a tap.
          <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
            {SAMPLE_SUGGESTIONS.map(({ id }) => (
              <Skeleton
                className="aspect-[3/2] w-full rounded-card lg:aspect-[4/5]"
                key={id}
              />
            ))}
          </div>
        ) : (
          <PromptBarSuggestions
            onSuggestionSelect={send}
            suggestions={startHere}
            variant="pictures"
          />
        )}
      </section>

      {techniqueSuggestions.length > 0 ? (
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
          <PromptBarSuggestions
            onSuggestionSelect={send}
            suggestions={techniqueSuggestions}
            variant="pictures"
          />
        </section>
      ) : null}
    </div>
  );
}
