import type { CreateAvatarVideoDto } from '@api/collections/videos/dto/create-avatar-video.dto';
import type { ToolExecutionContext } from '@api/services/agent-orchestrator/tools/agent-tool-executor.service';
import {
  AVATAR_VIDEO_ASPECT_RATIOS,
  getHeyGenAvatarEngine,
  HEYGEN_AVATAR_MOTION_EXPRESSIVENESS,
  HEYGEN_AVATAR_MOTION_PROMPT_MAX_LENGTH,
  HEYGEN_PHOTO_MODEL_KEYS,
  isAvatarVideoAspectRatio,
  isHeyGenAvatar6Engine,
  resolveAvatarVideoAspectRatio,
} from '@genfeedai/contracts/constants';
import { z } from 'zod';

const savedId = z.string().trim().min(1);
export const avatarRenderOptions = z
  .object({
    aspectRatio: z.enum(AVATAR_VIDEO_ASPECT_RATIOS).optional(),
    audioIngredientId: savedId.optional(),
    photoIngredientId: savedId.optional(),
    voiceId: savedId.optional(),
    model: z
      .string()
      .refine(
        (value) => !!getHeyGenAvatarEngine(value),
        'Unknown avatar engine',
      )
      .optional(),
    motion: z
      .strictObject({
        expressiveness: z.enum(HEYGEN_AVATAR_MOTION_EXPRESSIVENESS).optional(),
        prompt: z
          .string()
          .trim()
          .min(1)
          .max(HEYGEN_AVATAR_MOTION_PROMPT_MAX_LENGTH)
          .optional(),
      })
      .refine(
        (value) => value.prompt || value.expressiveness,
        'Specify expressiveness or a motion prompt',
      )
      .optional(),
  })
  .refine(
    (value) =>
      !value.photoIngredientId ||
      !value.model ||
      HEYGEN_PHOTO_MODEL_KEYS.includes(value.model),
    { path: ['model'], message: 'This engine cannot animate a portrait' },
  )
  .refine(
    (value) =>
      !value.motion ||
      (value.model
        ? isHeyGenAvatar6Engine(getHeyGenAvatarEngine(value.model))
        : !value.photoIngredientId),
    { path: ['motion'], message: 'Motion requires Avatar 6 or Avatar 6 Turbo' },
  );

/**
 * The format comes from the tool call, then the composer setting, then the
 * target platform, and defaults to portrait, so the agent never silently
 * renders a talking-head clip in the wrong frame.
 */
export function buildIdentityAvatarVideoBody(
  text: string | undefined,
  params: Record<string, unknown>,
  ctx: Pick<ToolExecutionContext, 'generationSettings'>,
): Pick<
  CreateAvatarVideoDto,
  | 'aspectRatio'
  | 'clonedVoiceId'
  | 'text'
  | 'useIdentity'
  | 'photoIngredientId'
  | 'audioIngredientId'
  | 'model'
  | 'motion'
> {
  const { voiceId, ...options } = avatarRenderOptions.parse(params);
  return {
    ...options,
    aspectRatio: resolveAvatarVideoAspectRatio({
      aspectRatio: [
        params.aspectRatio,
        ctx.generationSettings?.aspectRatio,
      ].find(isAvatarVideoAspectRatio),
      platform: params.platform,
    }),
    // A saved voice the caller chose replaces the brand default voice.
    ...(voiceId ? { clonedVoiceId: voiceId } : {}),
    ...(options.audioIngredientId ? {} : { text }),
    useIdentity: true,
  };
}
