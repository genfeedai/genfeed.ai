import {
  AD_MULTIPLIER_ORIGINAL_LOOK,
  type AdMultiplierAccounts,
  type AdMultiplierQuote,
  type AdMultiplierRun,
  type AdMultiplierSelection,
  type AdMultiplierVersion,
} from '@genfeedai/contracts/api-types/contracts/ad-multiplier-run.contract';
import {
  CURATED_MEDIA_MODELS,
  hasSourceVideoEdit,
  MODEL_KEYS,
  SOURCE_VIDEO_EDIT_LIMITS,
  type SourceVideoEditLimits,
} from '@genfeedai/contracts/constants';
import type { IIngredient } from '@genfeedai/contracts/interfaces';
import { getIngredientMetadata } from '@genfeedai/utils/media/ingredient-ledger.util';
import type {
  AdMultiplierChangeKind,
  AdMultiplierPerson,
  AdMultiplierPicks,
  AdMultiplierPricePart,
  AdMultiplierSupplier,
  AdMultiplierVideoCheck,
  AdMultiplierVoice,
} from '@/features/ad-multiplier/props/ad-multiplier.props';

export const AD_MULTIPLIER_CHANGE_KINDS: readonly AdMultiplierChangeKind[] = [
  'product',
  'clothing',
  'setting',
];

export const EMPTY_AD_MULTIPLIER_PICKS: AdMultiplierPicks = {
  changes: {},
  hasOriginalPerson: true,
  imageIds: [],
  languages: [],
  voiceIds: {},
};

/** The models that can edit an existing video, by name. */
export const AD_MULTIPLIER_MODELS: readonly { key: string; label: string }[] = [
  ...new Map(
    CURATED_MEDIA_MODELS.filter(({ key }) => hasSourceVideoEdit(key)).map(
      ({ key, label }) => [key as string, { key: key as string, label }],
    ),
  ).values(),
];

export function getAdMultiplierModelName(modelKey: string): string {
  return (
    AD_MULTIPLIER_MODELS.find(({ key }) => key === modelKey)?.label ?? modelKey
  );
}

const EDIT_LIMITS: ReadonlyMap<string, SourceVideoEditLimits> = new Map(
  Object.entries(SOURCE_VIDEO_EDIT_LIMITS),
);

function checkVideo(
  { seconds: length, sidePx }: SourceVideoEditLimits,
  { duration, height, width }: AdMultiplierVideoCheck['video'],
): AdMultiplierVideoCheck['problem'] {
  if (duration && duration < length.min) return 'short';
  if (duration && duration > length.max) return 'long';
  if (width && height && Math.min(width, height) < sidePx.min) return 'small';
  if (width && height && Math.max(width, height) > sidePx.max) return 'large';
  return undefined;
}

/**
 * Whether an avatar or a change can be made from this video, and the limits to
 * state. Without a chosen model the API tries the original's own model and then
 * Kling 4.0, so one of them taking the video is enough. A value that is not
 * known is left to the API.
 */
export function checkAdMultiplierVideo(
  ingredient: IIngredient,
  modelKey?: string,
): AdMultiplierVideoCheck {
  const metadata = getIngredientMetadata(ingredient);
  const video = {
    duration: metadata?.duration,
    height: metadata?.height,
    width: metadata?.width,
  };
  const original = EDIT_LIMITS.get(
    ingredient.modelUsed ?? metadata?.model ?? '',
  );
  const fallback =
    SOURCE_VIDEO_EDIT_LIMITS[MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V4];
  const chosen = modelKey ? EDIT_LIMITS.get(modelKey) : undefined;
  const limits =
    chosen ??
    (original && checkVideo(fallback, video) && !checkVideo(original, video)
      ? original
      : fallback);
  return { limits, problem: checkVideo(limits, video), video };
}

/**
 * The voice of every picked person: the one chosen by hand, or else the one
 * saved with the character when it can be used here. Nobody else is listed,
 * because they keep the original's voice.
 */
export function resolvePickedVoices(
  picks: AdMultiplierPicks,
  people: readonly AdMultiplierPerson[],
  voices: readonly AdMultiplierVoice[],
): Map<string, string> {
  const usable = new Set(voices.map(({ id }) => id));
  const resolved = new Map<string, string>();
  for (const imageId of picks.imageIds) {
    const chosen = picks.voiceIds[imageId];
    const own = people.find((person) => person.imageId === imageId)?.ownVoiceId;
    const voiceId = chosen === undefined ? own : chosen;
    if (voiceId && usable.has(voiceId)) resolved.set(imageId, voiceId);
  }
  return resolved;
}

/** The voices whose supplier account can be used now. */
export function getUsableVoices(
  voices: readonly AdMultiplierVoice[],
  accounts: AdMultiplierAccounts | undefined,
): AdMultiplierVoice[] {
  return voices.filter(({ source }) => hasSupplierAccount(accounts, source));
}

function hasSupplierAccount(
  accounts: AdMultiplierAccounts | undefined,
  supplier: AdMultiplierSupplier,
): boolean {
  return Boolean(
    supplier === 'HeyGen' ? accounts?.hasHeyGen : accounts?.hasElevenLabs,
  );
}

/**
 * The accounts to connect for more voices. ElevenLabs has ready-made voices,
 * so it is always worth it; HeyGen only adds voices the customer cloned there,
 * so it is named when nothing is connected or a character's voice is there.
 */
export function getMissingVoiceSuppliers(
  accounts: AdMultiplierAccounts | undefined,
  people: readonly AdMultiplierPerson[],
  voices: readonly AdMultiplierVoice[],
): AdMultiplierSupplier[] {
  if (!accounts) return [];
  const saved = new Set(people.map(({ ownVoiceId }) => ownVoiceId));
  const needsHeyGen =
    !accounts.hasElevenLabs ||
    voices.some(({ id, source }) => source === 'HeyGen' && saved.has(id));
  return [
    ...(accounts.hasElevenLabs ? [] : (['ElevenLabs'] as const)),
    ...(accounts.hasHeyGen || !needsHeyGen ? [] : (['HeyGen'] as const)),
  ];
}

/**
 * The sum behind a quote's total: how many versions of each sort run on credits
 * and what one of them costs. Versions on a customer's own account are left out.
 */
export function getPriceBreakdown({
  versions,
}: AdMultiplierQuote): AdMultiplierPricePart[] {
  const parts = new Map<string, AdMultiplierPricePart>();
  for (const { billingMode, credits, kind, lookId } of versions) {
    if (billingMode !== 'platform' || credits === 0) continue;
    const sort =
      kind === 'translation'
        ? 'languages'
        : isOriginalLook(lookId)
          ? 'originalEdits'
          : 'newAvatars';
    const key = `${sort}:${credits}`;
    const count = (parts.get(key)?.count ?? 0) + 1;
    parts.set(key, { count, credits, sort });
  }
  return [...parts.values()];
}

export function toAdMultiplierSelection(
  sourceVideoId: string,
  picks: AdMultiplierPicks,
  voiceIds: ReadonlyMap<string, string>,
): AdMultiplierSelection {
  return {
    sourceVideoId,
    avatars: picks.imageIds.map((imageId) => {
      const voiceId = voiceIds.get(imageId);
      return voiceId ? { imageId, voiceId } : { imageId };
    }),
    hasOriginalPerson: picks.hasOriginalPerson,
    languages: picks.languages,
    changes: AD_MULTIPLIER_CHANGE_KINDS.flatMap((kind) => {
      const change = picks.changes[kind];
      const instruction = change?.instruction.trim();
      if (!instruction) return [];
      return [
        {
          kind,
          instruction,
          ...(change?.imageId ? { imageId: change.imageId } : {}),
        },
      ];
    }),
    ...(picks.modelKey ? { modelKey: picks.modelKey } : {}),
  };
}

/** Languages alone keep the original footage, so its limits do not apply. */
export function hasAdMultiplierEdit({
  avatars,
  changes,
  hasOriginalPerson,
}: AdMultiplierSelection): boolean {
  return avatars.length > 0 || (hasOriginalPerson && changes.length > 0);
}

/** How many videos a selection makes; the untouched original is not one. */
export function countAdMultiplierVersions(
  selection: AdMultiplierSelection,
): number {
  const people = selection.avatars.length + Number(selection.hasOriginalPerson);
  const hasUntouchedOriginal =
    selection.hasOriginalPerson && selection.changes.length === 0;
  return (
    people * (selection.languages.length + 1) - Number(hasUntouchedOriginal)
  );
}

export function isAdMultiplierVersionLive({
  state,
}: AdMultiplierVersion): boolean {
  return state === 'pending' || state === 'submitted';
}

export function isAdMultiplierRunLive(run: AdMultiplierRun): boolean {
  return run.versions.some(isAdMultiplierVersionLive);
}

/** True when a version that was not ready before, or not there, is ready now. */
export function hasNewReadyVersion(
  before: readonly AdMultiplierRun[],
  now: readonly AdMultiplierRun[],
): boolean {
  const readyIds = (runs: readonly AdMultiplierRun[]) =>
    runs
      .flatMap(({ versions }) => versions)
      .flatMap(({ id, state }) => (state === 'ready' ? id : []));
  const seen = new Set(readyIds(before));
  return readyIds(now).some((id) => !seen.has(id));
}

/** The newest take of each person and language, grouped by person. */
export function groupLatestVersions(
  run: AdMultiplierRun,
): { lookId: string; versions: AdMultiplierVersion[] }[] {
  const looks = new Map<string, Map<string, AdMultiplierVersion>>();
  for (const version of run.versions) {
    const takes = looks.get(version.lookId) ?? new Map();
    takes.set(version.language ?? '', version);
    looks.set(version.lookId, takes);
  }
  return [...looks].map(([lookId, takes]) => ({
    lookId,
    versions: [...takes.values()],
  }));
}

export function sumRunCredits(run: AdMultiplierRun): {
  held: number;
  spent: number;
} {
  const sum = (billing: AdMultiplierVersion['billing']) =>
    run.versions
      .filter((version) => version.billing === billing)
      .reduce((total, version) => total + version.credits, 0);
  return { held: sum('reserved'), spent: sum('settled') };
}

export function isOriginalLook(lookId: string): boolean {
  return lookId === AD_MULTIPLIER_ORIGINAL_LOOK;
}
