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
import type { GenerateVoiceParams } from '@services/ingredients/voices.service';
import { resolveSpeechVoiceProvider } from '@/features/studio/playground/utils/studio-voice-selection';

/** The words an avatar speaks: the script field, else the prompt itself. */
export function resolveStudioAvatarScript(
  speech: string | undefined,
  promptText: string | undefined,
): string {
  return speech?.trim() || promptText?.trim() || '';
}

/** The narration request "Listen first" submits and prices, if it can speak. */
export function buildStudioAvatarSpeechRequest(
  settings: Pick<
    StudioPlaygroundSettings,
    'prioritize' | 'voiceId' | 'voiceRef'
  >,
  script: string,
): GenerateVoiceParams | null {
  const voiceProvider = resolveSpeechVoiceProvider(settings.voiceRef);
  if (!script || !settings.voiceId || !voiceProvider) return null;
  return {
    autoSelectModel: true,
    prioritize: settings.prioritize,
    speed: 1,
    text: script,
    voiceId: settings.voiceId,
    voiceProvider,
  };
}

/** The narration heard first, unless the script or voice changed since. */
export function resolveStudioAvatarAudio(
  settings: Pick<StudioPlaygroundSettings, 'avatarAudio' | 'voiceId'>,
  script: string,
): StudioPlaygroundSettings['avatarAudio'] {
  const audio = settings.avatarAudio;
  return audio?.script === script && audio.voiceId === settings.voiceId
    ? audio
    : undefined;
}

/**
 * Whether this render can use Avatar 6, the only engines that take a delivery
 * style or 2K. The API refuses both anywhere else, so Studio never sends them
 * there. Auto keeps a plain photo on Avatar IV.
 */
export function hasStudioAvatar6Controls(
  settings: Pick<StudioPlaygroundSettings, 'avatarRef' | 'avatarSceneUrl'>,
  modelKey: string,
): boolean {
  const lookEngines =
    !settings.avatarSceneUrl && settings.avatarRef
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
  const audio = resolveStudioAvatarAudio(settings, script);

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
    photoUrl:
      settings.avatarSceneUrl ??
      (settings.avatarRef ? undefined : settings.avatarPhotoUrl),
    avatarRef: settings.avatarSceneUrl ? undefined : settings.avatarRef,
    useIdentity: true,
    text: script,
    // The API takes saved audio or a voice, never both.
    ...(audio
      ? { audioIngredientId: audio.ingredientId }
      : {
          voiceId: settings.voiceId,
          voiceProvider: settings.voiceRef?.provider,
          voiceRef: settings.voiceRef,
        }),
    // Auto routes among the engines the look supports.
    ...(modelKey
      ? { autoSelectModel: false, model: modelKey }
      : { autoSelectModel: true, prioritize: settings.prioritize }),
  };
}
