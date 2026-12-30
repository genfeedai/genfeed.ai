'use client';

import { PROMPT_CATALOG_DATA } from '@genfeedai/contracts/constants/prompt-catalog.generated';
import { SegmentedControl } from '@ui/primitives/segmented-control';
import { usePathname } from 'next/navigation';
import { useTranslations } from 'next-intl';
import type {
  AgentStartPicture,
  AgentStartScreenViewProps,
} from '@/features/agents/props/agent-start-screen.props';
import { AgentStartGrid, isWidePicture } from './AgentStartGrid';

const START_HERE_LIMIT = 8;
/**
 * Catalog prompts that work as a plain first message: the ad prompts need a
 * script and the photo edits need an attached photo. Every catalog cover is a
 * 4:5 file, so a prompt that makes something wide shows the wide part of its
 * cover instead.
 */
const SAMPLE_SHAPES: Readonly<
  Record<string, Pick<AgentStartPicture, 'aspectRatio' | 'focus'>>
> = {
  'studio-animation': { aspectRatio: '4 / 5' },
  'studio-banner': { aspectRatio: '16 / 9', focus: '50% 88%' },
  'studio-dance': { aspectRatio: '4 / 5' },
  'studio-meme': { aspectRatio: '4 / 5' },
  'studio-profile-picture': { aspectRatio: '4 / 5' },
  'studio-youtube-thumbnail': { aspectRatio: '16 / 9', focus: '50% 22%' },
};
const SAMPLE_PICTURES: readonly AgentStartPicture[] =
  PROMPT_CATALOG_DATA.flatMap(({ cover, key, text }) => {
    const shape = SAMPLE_SHAPES[key];
    return cover && shape
      ? [{ ...shape, id: key, label: text, pictureUrl: cover, prompt: text }]
      : [];
  });

const NO_PICTURES: readonly AgentStartPicture[] = [];

/**
 * What an empty conversation shows under its prompt: a switch to Quick create,
 * then Start here (the brand's own suggestions, then samples) and Techniques,
 * each a picture of what the prompt makes. It reads no account data, so it is
 * the same signed out.
 */
export function AgentStartScreenView({
  brandPictures = NO_PICTURES,
  isLoading = false,
  onSend,
  quickCreateHref,
  techniques,
}: AgentStartScreenViewProps) {
  const translate = useTranslations('common.agentWorkspace.start');
  const pathname = usePathname();
  // Until the brand's pictures are in, the samples' shapes hold the place.
  // Two-column pictures go first: after a tall one they leave a hole.
  const startHere = [
    ...(isLoading ? NO_PICTURES : brandPictures).toSorted(
      (a, b) => Number(isWidePicture(b)) - Number(isWidePicture(a)),
    ),
    ...SAMPLE_PICTURES,
  ].slice(0, START_HERE_LIMIT);
  const techniquePictures = techniques.map(
    ({ aspectRatio, pictureUrl, template }) => ({
      aspectRatio,
      description: template.description,
      id: template.id,
      label: template.name,
      pictureUrl,
      prompt: translate('runTechnique', { name: template.name }),
    }),
  );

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
        <AgentStartGrid
          isLoading={isLoading}
          onSend={onSend}
          pictures={startHere}
        />
      </section>

      {/* Held back with Start here: its height would move these cards. */}
      {!isLoading && techniquePictures.length > 0 ? (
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
          <AgentStartGrid onSend={onSend} pictures={techniquePictures} />
        </section>
      ) : null}
    </div>
  );
}
