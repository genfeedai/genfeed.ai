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
