import { AssetScope } from '@genfeedai/contracts';
import { z } from 'zod';

export const brandSchema = z.object({
  backgroundColor: z.string().optional(),
  defaultCopywritingModel: z.string().nullable().optional(),
  defaultImageEditModel: z.string().nullable().optional(),
  defaultImageModel: z.string().nullable().optional(),
  defaultImageToVideoModel: z.string().nullable().optional(),
  defaultMusicModel: z.string().nullable().optional(),
  defaultRewritingModel: z.string().nullable().optional(),
  defaultVideoModel: z.string().nullable().optional(),
  defaultVoiceModel: z.string().nullable().optional(),
  description: z.string().optional(),
  fontFamily: z.string().optional(),
  instagramHandle: z.string().optional(),
  isActive: z.boolean().optional(),
  isFleetEnabled: z.boolean().optional(),
  isPublicAnalyticsEnabled: z.boolean().optional(),
  label: z.string().min(1),
  primaryColor: z.string().optional(),
  scope: z.nativeEnum(AssetScope).optional(),
  secondaryColor: z.string().optional(),
  slug: z.string().min(1),
  text: z.string().optional(),
});

export type BrandSchema = z.infer<typeof brandSchema>;

export const brandGenerateSchema = z.object({
  prompt: z.string().trim().min(1, 'Prompt is required'),
});

export type BrandGenerateSchema = z.infer<typeof brandGenerateSchema>;
