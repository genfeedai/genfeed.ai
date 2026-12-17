import {
  AVATAR_DELIVERY_MOTIONS,
  DEFAULT_AVATAR_DELIVERY,
  getEligibleHeyGenAvatarEngines,
  getHeyGenAvatarEngine,
  isHeyGenAvatar6Engine,
  resolveAvatarVideoAspectRatio,
} from '@genfeedai/contracts/constants';
import type { HeyGenAvatarVideoRequest } from '@genfeedai/contracts/interfaces';
import type { StudioPlaygroundSettings } from '@genfeedai/contracts/interfaces/studio/studio-playground.interface';

/** The words an avatar speaks: the script field, else the prompt itself. */
export function resolveStudioAvatarScript(
  speech: string | undefined,
  promptText: string | undefined,
): string {
  return speech?.trim() || promptText?.trim() || '';
}

/**
 * Whether this render can use Avatar 6, the only engines that take a delivery
 * style or 2K. The API refuses both anywhere else, so Studio never sends them
 * there. Auto keeps a plain photo on Avatar IV.
 */
export function hasStudioAvatar6Controls(
  settings: Pick<StudioPlaygroundSettings, 'avatarRef'>,
  modelKey: string,
): boolean {
  const lookEngines = settings.avatarRef
    ? getEligibleHeyGenAvatarEngines(settings.avatarRef)
    : undefined;
  if (!modelKey) return lookEngines?.some(isHeyGenAvatar6Engine) ?? false;

  const engine = getHeyGenAvatarEngine(modelKey);
  return (
    isHeyGenAvatar6Engine(engine) && (lookEngines?.includes(engine) ?? true)
  );
}

/**
 * The avatar render Studio submits. Generate and the composer's quote both
 * send this body, so the estimate prices exactly what admission holds.
 * `modelKey` is the resolved engine, or empty for Auto.
 */
export function buildStudioAvatarRequest(
  settings: StudioPlaygroundSettings,
  script: string,
  modelKey: string,
): HeyGenAvatarVideoRequest {
  const hasAvatar6Controls = hasStudioAvatar6Controls(settings, modelKey);
  const motion = hasAvatar6Controls
    ? AVATAR_DELIVERY_MOTIONS[
        settings.avatarDelivery ?? DEFAULT_AVATAR_DELIVERY
      ]
    : undefined;

  return {
    aspectRatio: resolveAvatarVideoAspectRatio({
      aspectRatio: settings.aspectRatio,
    }),
    ...(hasAvatar6Controls && settings.resolution === '2k'
      ? { resolution: '2k' as const }
      : {}),
    ...(motion ? { motion } : {}),
    // `avatarId` on this endpoint means a HeyGen catalog id. Genfeed
    // portraits are our own ingredients, so they travel as `photoUrl`.
    photoUrl: settings.avatarRef ? undefined : settings.avatarPhotoUrl,
    avatarRef: settings.avatarRef,
    useIdentity: true,
    voiceRef: settings.voiceRef,
    voiceProvider: settings.voiceRef?.provider,
    text: script,
    voiceId: settings.voiceId,
    // Auto routes among the engines the look supports.
    ...(modelKey
      ? { autoSelectModel: false, model: modelKey }
      : { autoSelectModel: true, prioritize: settings.prioritize }),
  };
}
