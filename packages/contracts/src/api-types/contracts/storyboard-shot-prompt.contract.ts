import type { StoryboardAssetEntry } from './storyboard-asset-bible.contract';
import type {
  StoryboardPlan,
  StoryboardReferenceRole,
  StoryboardShot,
  StoryboardShotCut,
  StoryboardShotReferenceRole,
} from './storyboard-plan.contract';

const REGEX_SPECIAL_CHARS_PATTERN = /[.*+?^${}()|[\]\\]/g;

/** Role references go to the model in this order, after the shot's still. */
const ROLE_ORDER: readonly StoryboardReferenceRole[] = [
  'environment',
  'character_face',
  'character_body',
  'prop',
  'style',
];

const ROLE_PHRASES: Record<
  StoryboardReferenceRole,
  (label?: string) => string
> = {
  environment: (label) =>
    label ? `the environment (${label})` : 'the environment',
  character_face: (label) =>
    label ? `the face of ${label}` : "the main character's face",
  character_body: (label) =>
    label
      ? `the body and costume of ${label}`
      : "the main character's body and costume",
  prop: (label) => (label ? `the prop (${label})` : 'a prop'),
  style: () => 'the visual style to match',
};

function mentions(action: string, name: string): boolean {
  const escaped = name.replace(REGEX_SPECIAL_CHARS_PATTERN, '\\$&');
  return new RegExp(
    `(^|[^\\p{L}\\p{N}])${escaped}($|[^\\p{L}\\p{N}])`,
    'iu',
  ).test(action);
}

/** The shot's speaker, then every other cast member its action names. */
export function storyboardShotCast(plan: StoryboardPlan, shot: StoryboardShot) {
  const speaker = plan.cast.find((member) => member.id === shot.speakerId);
  const cast = [
    ...(speaker ? [speaker] : []),
    ...plan.cast.filter(
      (member) => member !== speaker && mentions(shot.action, member.name),
    ),
  ];
  return { speaker, cast };
}

/**
 * The asset bible entries with a real size that a shot includes (#12699): its
 * cast members' faces and bodies, and the props and places its action names.
 * One entry per subject label; the first one wins.
 */
export function storyboardShotSizedEntries(
  plan: StoryboardPlan,
  shot: StoryboardShot,
): StoryboardAssetEntry[] {
  const { cast } = storyboardShotCast(plan, shot);
  const castIds = new Set(cast.map((member) => member.id));
  const seen = new Set<string>();
  return (plan.assetBible ?? []).filter((entry) => {
    if (!entry.realSize) return false;
    const label = entry.label.trim();
    const isIncluded = entry.castMemberId
      ? castIds.has(entry.castMemberId)
      : mentions(shot.action, label);
    if (!isIncluded || seen.has(label.toLowerCase())) return false;
    seen.add(label.toLowerCase());
    return true;
  });
}

function formatCm(value: number): string {
  return `${Number.isInteger(value) ? value : Number(value.toFixed(1))} cm`;
}

/**
 * The relative-size line for a shot: each sized subject's real size, then how
 * the smallest compares with each larger one that is measured the same way.
 * A bare number is not enough for a model to hold the size, so the ratio is
 * stated too.
 */
export function storyboardShotScaleLine(
  plan: StoryboardPlan,
  shot: StoryboardShot,
): string {
  const sized = storyboardShotSizedEntries(plan, shot);
  if (sized.length === 0) return '';
  const sizes = sized.flatMap((entry) =>
    entry.realSize ? [{ label: entry.label.trim(), ...entry.realSize }] : [],
  );
  const absolute = sizes.map(
    (size) =>
      `${size.label} is about ${formatCm(size.valueCm)} (${size.measure})`,
  );
  const ratios = sizes.flatMap((small) =>
    sizes
      .filter(
        (large) =>
          large.measure === small.measure && large.valueCm > small.valueCm,
      )
      .map(
        (large) =>
          `${small.label} is about ${Math.round((small.valueCm / large.valueCm) * 100)}% of ${large.label}'s ${small.measure}`,
      ),
  );
  return `Real sizes, keep them in proportion: ${[...absolute, ...ratios].join('; ')}.`;
}

function seconds(value: number): string {
  return String(value);
}

function cutLine(cut: StoryboardShotCut): string {
  const camera = cut.camera?.trim();
  return `${seconds(cut.startSeconds)}-${seconds(cut.endSeconds)}s: ${cut.framing.trim()}${camera ? `, ${camera}` : ''}.`;
}

/**
 * The asset bible images of the cast members in a shot (#9616): each one's
 * chosen face and body, as role references labelled with their name.
 */
export function storyboardShotBibleReferences(
  plan: StoryboardPlan,
  shot: StoryboardShot,
): StoryboardShotReferenceRole[] {
  const { cast } = storyboardShotCast(plan, shot);
  return cast.flatMap((member) =>
    (plan.assetBible ?? []).flatMap((entry) =>
      entry.castMemberId === member.id &&
      entry.chosenAssetId &&
      (entry.kind === 'character_face' || entry.kind === 'character_body')
        ? [
            {
              assetId: entry.chosenAssetId,
              role: entry.kind,
              label: member.name,
            },
          ]
        : [],
    ),
  );
}

/**
 * The references a shot names, in the order the video model receives them:
 * its current still (the first frame on image-to-video models), then the
 * images the person gave a role and the asset bible images of its cast, by
 * role.
 */
export function storyboardShotNamedReferences(
  plan: StoryboardPlan,
  shot: StoryboardShot,
) {
  const references = [
    ...(shot.referenceRoles ?? []),
    ...storyboardShotBibleReferences(plan, shot),
  ];
  const roles = ROLE_ORDER.flatMap((role) =>
    references
      .filter((reference) => reference.role === role)
      .map((reference) => ({
        assetId: reference.assetId,
        phrase: ROLE_PHRASES[role](reference.label?.trim() || undefined),
        hasRole: true,
        isPerson: role === 'character_face' || role === 'character_body',
      })),
  );
  // A sized subject's true-size photo goes after the role references.
  const scales = storyboardShotSizedEntries(plan, shot).flatMap((entry) =>
    entry.scaleAssetId && entry.realSize
      ? [
          {
            assetId: entry.scaleAssetId,
            phrase: `a true-size scale reference for ${entry.label.trim()} (about ${formatCm(entry.realSize.valueCm)}, ${entry.realSize.measure})`,
            hasRole: true,
            isPerson: false,
          },
        ]
      : [],
  );
  const named = [...roles, ...scales];
  const stillId =
    shot.stillFreshness === 'fresh' ? shot.stillAssetId : undefined;
  if (!stillId) return named;
  // A still that also has a role is sent once and described both ways.
  const stillRole = named.find((reference) => reference.assetId === stillId);
  return [
    {
      assetId: stillId,
      phrase: stillRole
        ? `the opening frame and ${stillRole.phrase}`
        : 'the opening frame',
      hasRole: Boolean(stillRole),
    },
    ...named.filter((reference) => reference !== stillRole),
  ];
}

export interface StoryboardShotPromptOptions {
  /** The model renders native audio: dialogue and sound effects enter the prompt. */
  readonly isAudioEnabled: boolean;
  /** The most image references the model accepts. */
  readonly maxReferences: number;
}

export interface StoryboardCompiledShotPrompt {
  readonly prompt: string;
  readonly referenceAssetIds: string[];
  /** Images the shot names; more than `maxReferences` blocks the quote. */
  readonly namedReferenceCount: number;
  /** True when the person wrote the prompt themselves. */
  readonly isCustom: boolean;
}

/**
 * The video prompt and references for one shot on one model (#9617). Named
 * references come first and the preamble says what each image is. Unnamed
 * cast and style references fill any room left. Timed cuts, the spoken line
 * and sound effects follow the action. A prompt the person wrote replaces
 * the compiled text; the references stay the same.
 */
export function compileStoryboardShotPrompt(
  plan: StoryboardPlan,
  shot: StoryboardShot,
  options: StoryboardShotPromptOptions,
): StoryboardCompiledShotPrompt {
  const limit = Math.max(0, options.maxReferences);
  const named = storyboardShotNamedReferences(plan, shot);
  const { speaker, cast } = storyboardShotCast(plan, shot);
  const fill = [
    ...(shot.onScreenSpeaker && speaker?.avatarAssetId
      ? [speaker.avatarAssetId]
      : []),
    ...cast.flatMap((member) => member.referenceAssetIds),
    ...plan.styleReferenceAssetIds,
  ];
  const referenceAssetIds = [
    ...new Set([...named.map((reference) => reference.assetId), ...fill]),
  ].slice(0, limit);
  const sent = named.filter((reference) =>
    referenceAssetIds.includes(reference.assetId),
  );
  // A person in the asset bible and the on-screen speaker's avatar are cast
  // references too.
  const hasCastReferences =
    sent.some((reference) => 'isPerson' in reference && reference.isPerson) ||
    cast.some((member) =>
      [member.avatarAssetId, ...member.referenceAssetIds].some(
        (id) => id !== undefined && referenceAssetIds.includes(id),
      ),
    );
  const customPrompt = shot.videoPrompt?.trim();
  const prompt =
    customPrompt ||
    [
      // Without roles the images need no introduction.
      sent.some((reference) => reference.hasRole)
        ? `Reference images: ${sent
            .map(
              (reference, index) => `image ${index + 1} is ${reference.phrase}`,
            )
            .join('; ')}.`
        : '',
      shot.action.trim(),
      storyboardShotScaleLine(plan, shot),
      ...(shot.cuts ?? []).map(cutLine),
      options.isAudioEnabled && shot.dialogue?.trim()
        ? `Spoken line: "${shot.dialogue.trim()}"`
        : '',
      options.isAudioEnabled && shot.sfx?.length
        ? `Sound effects: ${shot.sfx.map((line) => line.trim()).join(', ')}.`
        : '',
      hasCastReferences
        ? 'Keep every person consistent with the reference images.'
        : '',
      plan.styleLabel?.trim() ? `Visual style: ${plan.styleLabel.trim()}.` : '',
    ]
      .filter(Boolean)
      .join(' ');
  return {
    prompt,
    referenceAssetIds,
    namedReferenceCount: named.length,
    isCustom: Boolean(customPrompt),
  };
}
