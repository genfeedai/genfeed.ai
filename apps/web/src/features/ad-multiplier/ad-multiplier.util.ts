import {
  AD_MULTIPLIER_ORIGINAL_LOOK,
  type AdMultiplierRun,
  type AdMultiplierSelection,
  type AdMultiplierVersion,
} from '@genfeedai/contracts/api-types/contracts/ad-multiplier-run.contract';
import {
  CURATED_MEDIA_MODELS,
  hasSourceVideoEdit,
} from '@genfeedai/contracts/constants';
import type {
  AdMultiplierChangeKind,
  AdMultiplierPerson,
  AdMultiplierPicks,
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
