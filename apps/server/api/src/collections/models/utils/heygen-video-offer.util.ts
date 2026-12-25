import { HEYGEN_VIDEO_PROMPT_MAX } from '@api/services/integrations/heygen/helpers/heygen-video';
import { ASPECT_RATIOS } from '@genfeedai/contracts/constants';
import { z } from 'zod';

// This is the prepared fal request. Reference media have a different billable
// duration and the direct adapter omits their requested framing.
const sharedInput = z.strictObject({
  prompt: z.string().min(1).max(HEYGEN_VIDEO_PROMPT_MAX),
  prompt_enhancement: z.literal('disabled'),
  duration: z.number().int().min(5).max(15),
  resolution: z.enum(['480p', '768p', '1080p', '2k']),
  aspect_ratio: z.enum(ASPECT_RATIOS.HEYGEN_VIDEO).optional(),
  image_url: z.url({ protocol: /^https$/ }).optional(),
  seed: z.number().int().min(0).max(0xffffffff).optional(),
});

export function mapHeyGenVideoOffer(input: unknown) {
  const parsed = sharedInput.safeParse(input);
  if (!parsed.success) return null;
  const { image_url, aspect_ratio, ...values } = parsed.data;
  if (image_url) {
    if (aspect_ratio) return null;
    return { ...values, image: image_url };
  }
  if (!aspect_ratio) return null;
  if (
    (values.resolution === '1080p' || values.resolution === '2k') &&
    aspect_ratio !== '16:9' &&
    aspect_ratio !== '9:16'
  )
    return null;
  return { ...values, aspect_ratio };
}
