import {
  AD_MULTIPLIER_MAX_VERSIONS,
  AD_MULTIPLIER_ORIGINAL_LOOK,
  AD_MULTIPLIER_RUN_CONTRACT,
  type AdMultiplierQuote,
  type AdMultiplierSelection,
  adMultiplierModelSchema,
  adMultiplierSelectionSchema,
  adMultiplierVersionSchema,
} from '@genfeedai/contracts/api-types/contracts/ad-multiplier-run.contract';
import { z } from 'zod';

/** What the original says, in the new voice, and everything else it plays. */
const adMultiplierVoicedSoundSchema = z
  .object({
    backgroundKey: z.string().min(1),
    speechKey: z.string().min(1),
  })
  .strict();

/** A version as the run stores it: the public one plus its billing journal. */
const adMultiplierOperationSchema = adMultiplierVersionSchema
  .extend({
    actorUserId: z.string().min(1),
    reservationId: z.string().min(1).optional(),
    /** Set while one worker owns the current step, so two never repeat it. */
    claimedAt: z.string().datetime().optional(),
    isSoundRestored: z.boolean().optional(),
    soundAttempts: z.number().int().nonnegative().optional(),
    /** Stored sound of an avatar with a voice of its own, so it is made once. */
    voicedSound: adMultiplierVoicedSoundSchema.optional(),
  })
  .strict();

export const adMultiplierStoredConfigSchema = z
  .object({
    contract: z.literal(AD_MULTIPLIER_RUN_CONTRACT),
    clientRequestId: z.string().uuid(),
    createdByUserId: z.string().min(1),
    inputHash: z.string(),
    revision: z.number().int().positive(),
    selection: adMultiplierSelectionSchema,
    model: adMultiplierModelSchema.nullable(),
    hasSourceSound: z.boolean(),
    operations: z.array(adMultiplierOperationSchema).min(1),
  })
  .strict();

export type AdMultiplierOperation = z.infer<typeof adMultiplierOperationSchema>;
export type AdMultiplierVoicedSound = z.infer<
  typeof adMultiplierVoicedSoundSchema
>;
export type AdMultiplierStoredConfig = z.infer<
  typeof adMultiplierStoredConfigSchema
>;

export interface AdMultiplierRunScope {
  brandId: string;
  organizationId: string;
  runId: string;
}

type PlannedVersion = Pick<
  AdMultiplierQuote['versions'][number],
  'kind' | 'language' | 'lookId'
>;

/** Avatars x languages, each edit listed before the translations of it. */
export function planAdMultiplierVersions(
  selection: AdMultiplierSelection,
): PlannedVersion[] {
  const looks = [
    ...(selection.hasOriginalPerson ? [AD_MULTIPLIER_ORIGINAL_LOOK] : []),
    ...selection.avatars.map((avatar) => avatar.imageId),
  ];
  return looks.flatMap((lookId): PlannedVersion[] => [
    ...(needsEdit(selection, lookId)
      ? [{ kind: 'edit' as const, language: null, lookId }]
      : []),
    ...selection.languages.map((language) => ({
      kind: 'translation' as const,
      language,
      lookId,
    })),
  ]);
}

/** The original person stays untouched footage until something else changes. */
export function needsEdit(
  selection: AdMultiplierSelection,
  lookId: string,
): boolean {
  return lookId !== AD_MULTIPLIER_ORIGINAL_LOOK || selection.changes.length > 0;
}

/** The voice picked for a new person; none keeps the original's voice. */
export function pickedVoiceId(
  selection: AdMultiplierSelection,
  lookId: string,
): string | undefined {
  return selection.avatars.find((avatar) => avatar.imageId === lookId)?.voiceId;
}

export function describeAdMultiplierPlanError(
  versionCount: number,
): string | undefined {
  if (versionCount === 0)
    return 'Pick an avatar, a language or something else to change.';
  if (versionCount > AD_MULTIPLIER_MAX_VERSIONS)
    return `One run makes at most ${AD_MULTIPLIER_MAX_VERSIONS} versions; this selection makes ${versionCount}.`;
  return undefined;
}

/** The edit's pictures and the words that say what each one is for. */
export function buildAdMultiplierEdit(
  selection: AdMultiplierSelection,
  lookId: string,
): { prompt: string; references: string[] } {
  const references: string[] = [];
  const picture = (imageId: string | undefined) => {
    if (!imageId) return '';
    references.push(imageId);
    return ` Match reference image ${references.length}.`;
  };
  const lines: string[] = [];
  if (lookId !== AD_MULTIPLIER_ORIGINAL_LOOK)
    lines.push(
      `Replace the main person with another person, the same one in every shot.${picture(lookId)}`,
    );
  for (const change of selection.changes)
    lines.push(
      `Change the ${change.kind}: ${change.instruction}.${picture(change.imageId)}`,
    );
  lines.push(
    'Keep everything else exactly as it is: cuts, timing, camera movement, framing, gestures, mouth movement, and any text on screen.',
  );
  return { prompt: lines.join('\n'), references };
}

export function isLiveAdMultiplierOperation(
  operation: Pick<AdMultiplierOperation, 'state'>,
): boolean {
  return operation.state === 'pending' || operation.state === 'submitted';
}

/** Retries are appended, so the last operation of a slot is the current one. */
export function latestAdMultiplierOperation(
  operations: readonly AdMultiplierOperation[],
  slot: PlannedVersion,
): AdMultiplierOperation | undefined {
  return operations
    .filter(
      (operation) =>
        operation.kind === slot.kind &&
        operation.lookId === slot.lookId &&
        operation.language === slot.language,
    )
    .at(-1);
}

/**
 * The finished video a translation starts from: the source itself, or the
 * newest usable edit of its look. An edit being retried does not take away the
 * one that is already finished.
 */
export function resolveTranslationSource(
  config: Pick<AdMultiplierStoredConfig, 'operations' | 'selection'>,
  lookId: string,
):
  | { assetId: string; state: 'ready' }
  | { assetId?: undefined; state: 'failed' | 'waiting' } {
  if (!needsEdit(config.selection, lookId))
    return { assetId: config.selection.sourceVideoId, state: 'ready' };
  const edits = config.operations.filter(
    (operation) => operation.kind === 'edit' && operation.lookId === lookId,
  );
  const ready = edits.filter((edit) => edit.state === 'ready').at(-1);
  if (ready?.assetId) return { assetId: ready.assetId, state: 'ready' };
  return {
    state: edits.some(isLiveAdMultiplierOperation) ? 'waiting' : 'failed',
  };
}
