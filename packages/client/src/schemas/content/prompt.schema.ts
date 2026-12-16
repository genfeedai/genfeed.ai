import { RouterPriority } from '@genfeedai/contracts';
import { z } from 'zod';

export const promptTextareaSchema = z.object({
  action: z.string().optional(),
  autoSelectModel: z.boolean().optional(),
  avatarId: z.string().optional(),
  blacklist: z.array(z.string()),
  brand: z.string(),
  brandLayer: z
    .object({
      headline: z.string().optional(),
      logo: z.boolean().optional(),
    })
    .optional(),
  brandingMode: z.enum(['off', 'brand']).optional(),
  camera: z.string().optional(),
  cameraMovement: z.string().optional(),
  category: z.string(),
  crunControls: z
    .object({
      modelKey: z.string().min(1),
      contractVersion: z.string().min(1),
      outputFormat: z.string().optional(),
      aspectRatio: z.string().optional(),
      negativePrompt: z.string().optional(),
      guidanceScale: z.number().finite().optional(),
      translatePrompt: z.boolean().optional(),
    })
    .strict()
    .optional(),
  duration: z.number().optional(),
  endFrame: z.string().optional(),
  folder: z.string().optional(),
  fontFamily: z.string(),
  format: z.string(),
  height: z.number(),
  isAudioEnabled: z.boolean().optional(),
  isBrandingEnabled: z.boolean().optional(),
  lens: z.string().optional(),
  lighting: z.string().optional(),
  // Models field remains for explicit overrides.
  models: z.array(z.string()),
  mood: z.string().optional(),
  outputs: z.number().optional(),
  prioritize: z.nativeEnum(RouterPriority).optional(),
  prompt_template: z.string().optional(),
  // Quality tier for simplified model selection (standard, premium, ultra)
  quality: z.enum(['standard', 'premium', 'ultra']),
  references: z.array(z.string()).optional(),
  resolution: z.string().optional(),
  scene: z.string().optional(),
  sceneDescription: z.string().optional(),
  seed: z.number().optional(),
  sounds: z.array(z.string()),
  speech: z.string().optional(),
  style: z.string(),
  subject: z.string().optional(),
  tags: z.array(z.string()),
  text: z.string().min(1, 'Prompt text is required'),
  voiceId: z.string().optional(),
  videoReferences: z.array(z.string()).optional(),
  audioReferences: z.array(z.string()).max(3).optional(),
  width: z.number(),
});

export type PromptTextareaSchema = z.infer<typeof promptTextareaSchema>;

export const promptAvatarSchema = z.object({
  avatarId: z.string().trim().min(1, 'Avatar selection is required'),
  category: z.string(),
  isCaptionEnabled: z.boolean(),
  text: z.string().trim().min(1, 'Speech text is required'),
  voiceId: z.string().trim().min(1, 'Voice selection is required'),
});

export type PromptAvatarSchema = z.infer<typeof promptAvatarSchema>;
