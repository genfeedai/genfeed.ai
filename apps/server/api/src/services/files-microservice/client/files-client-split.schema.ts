import { z } from 'zod';

const splitUploadedFrameSchema = z.object({
  col: z.number().int().nonnegative(),
  height: z.number().int().positive(),
  index: z.number().int().nonnegative(),
  row: z.number().int().nonnegative(),
  s3Key: z.string().min(1),
  size: z.number().int().nonnegative(),
  url: z.string().min(1),
  width: z.number().int().positive(),
});

export const splitUploadedFramesResponseSchema = z.object({
  frames: z.array(splitUploadedFrameSchema),
});

export type SplitUploadedFrame = z.infer<typeof splitUploadedFrameSchema>;

export const uploadMetadataSchema = z
  .object({
    s3Key: z.string().min(1).optional(),
    contentType: z.string().optional(),
    thumbnailKey: z.string().min(1).optional(),
    thumbnailUrl: z.string().optional(),
    width: z.number().optional(),
    height: z.number().optional(),
    duration: z.number().optional(),
    size: z.number().optional(),
    hasAudio: z.boolean().optional(),
    audioCodec: z.string().optional(),
    container: z.string().optional(),
    publicUrl: z.string().optional(),
  })
  .passthrough();
