import type { FilmType } from '@genfeedai/contracts/constants';
import type { MarketingLocale } from '@website-src/i18n/locale-codes';
import type { FilmPerson } from './film-draft';
import { LOOKS, type LocalWords, local, SUGGESTIONS } from './film-flow-copy';

/** One answer tapped from a list. */
export interface FilmChoiceStep {
  kind: 'choice';
  /** The question it answers in the film's questionnaire. */
  key: string;
  /** Ready answers; without them the question's own options are listed. */
  suggestions?: readonly LocalWords[];
  /** The buyer may leave the answer to us. */
  isOpen?: boolean;
}

export type FilmStep =
  | { kind: 'recipient' | 'names' | 'photo' | 'looks' | 'email' }
  | FilmChoiceStep;

const TONE: FilmChoiceStep = { kind: 'choice', key: 'tone' };

/** The story questions worth a step. The others wait, optional, at the end. */
const STORY: Record<FilmType, readonly FilmChoiceStep[]> = {
  couple: [
    { kind: 'choice', key: 'duration', suggestions: SUGGESTIONS.duration },
    {
      kind: 'choice',
      key: 'meeting',
      suggestions: SUGGESTIONS.meeting,
      isOpen: true,
    },
    {
      kind: 'choice',
      key: 'memory',
      suggestions: SUGGESTIONS.coupleMemory,
      isOpen: true,
    },
    {
      kind: 'choice',
      key: 'gesture',
      suggestions: SUGGESTIONS.gesture,
      isOpen: true,
    },
    TONE,
  ],
  kids: [
    { kind: 'choice', key: 'world' },
    {
      kind: 'choice',
      key: 'interests',
      suggestions: SUGGESTIONS.interests,
      isOpen: true,
    },
    {
      kind: 'choice',
      key: 'strength',
      suggestions: SUGGESTIONS.strength,
      isOpen: true,
    },
    TONE,
  ],
  'two-adults': [
    {
      kind: 'choice',
      key: 'relationship',
      suggestions: SUGGESTIONS.relationship,
    },
    {
      kind: 'choice',
      key: 'memory',
      suggestions: SUGGESTIONS.adultsMemory,
      isOpen: true,
    },
    {
      kind: 'choice',
      key: 'wish',
      suggestions: SUGGESTIONS.wish,
      isOpen: true,
    },
    TONE,
  ],
};

/**
 * The steps a buyer goes through: taps first, then names and a photo, and the
 * email once there is a story to send. A photos order already has its faces.
 */
export function filmSteps({
  asksRecipient,
  hasPhotoOrder,
  isDescribed,
  type,
}: {
  asksRecipient: boolean;
  hasPhotoOrder: boolean;
  /** The buyer goes on without a photo. */
  isDescribed: boolean;
  type: FilmType;
}): FilmStep[] {
  return [
    ...(asksRecipient ? [{ kind: 'recipient' } as const] : []),
    ...STORY[type],
    { kind: 'names' },
    ...(hasPhotoOrder ? [] : [{ kind: 'photo' } as const]),
    ...(!hasPhotoOrder && isDescribed ? [{ kind: 'looks' } as const] : []),
    { kind: 'email' },
  ];
}

/** The ready answer these words are, in any language the buyer switched from. */
export function suggestionOf(
  { suggestions }: FilmChoiceStep,
  answer: string | undefined,
): LocalWords | undefined {
  return suggestions?.find((words) => words.some((w) => w === answer));
}

/** The answers as the story reads them: ready ones in the film's language. */
export function storyAnswers(
  type: FilmType,
  answers: Record<string, string>,
  locale: MarketingLocale,
): Record<string, string> {
  const story = { ...answers };
  for (const step of STORY[type]) {
    const words = suggestionOf(step, answers[step.key]);
    if (words) story[step.key] = local(words, locale);
  }
  return story;
}

/** Name, age and role, as far as the buyer gave them. */
export function filmPeople(people: readonly FilmPerson[]): string {
  return people
    .map((p) =>
      [p.name, p.age, p.role]
        .map((part) => part.trim())
        .filter(Boolean)
        .join(', '),
    )
    .join(' / ');
}

/** Without these a character could not be told from any other. */
export const REQUIRED_LOOKS = ['age', 'skin', 'hair'] as const;

/** Short enough for the request once the longest tiles come before it. */
export const LOOKS_NOTE_LENGTH = 100;

export function hasLooks({ looks }: FilmPerson): boolean {
  return REQUIRED_LOOKS.every((field) => looks[field]);
}

/**
 * The tapped looks in words. English whatever the page's language: this is
 * the drawing instruction, not a line of the story.
 */
export function drawnLooks({ looks }: FilmPerson): string {
  const drawn = (field: keyof typeof LOOKS, value: string | undefined) =>
    Object.entries(LOOKS[field]).find(([key]) => key === value)?.[1].drawn;
  const details = (looks.details ?? '')
    .split(' ')
    .map((value) => drawn('details', value));
  return [
    ...REQUIRED_LOOKS.map((field) => drawn(field, looks[field])),
    ...details,
    looks.note?.trim(),
  ]
    .filter(Boolean)
    .join(', ');
}
