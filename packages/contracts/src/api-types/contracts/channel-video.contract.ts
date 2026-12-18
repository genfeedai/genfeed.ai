import { z } from 'zod';
import { mediaReadinessDiagnosticSchema } from './media-readiness.contract';

/** Whether one connected account converts off-spec videos by itself (#13626). */
export const channelVideoSettingSchema = z.object({
  isAutoConvertEnabled: z.boolean(),
  /** False when Genfeed cannot convert videos for this channel yet. */
  isAvailable: z.boolean(),
});
export type ChannelVideoSetting = z.infer<typeof channelVideoSettingSchema>;

export const channelVideoConversionStateSchema = z.object({
  copyId: z.string(),
  reason: z.string().optional(),
  state: z.enum(['failed', 'processing', 'ready']),
});
export type ChannelVideoConversionState = z.infer<
  typeof channelVideoConversionStateSchema
>;

/** How one video stands against one connected account's channel limits. */
export const channelVideoStatusSchema = channelVideoSettingSchema.extend({
  assetId: z.string(),
  /** The copy made for this channel, when there is one. */
  conversion: channelVideoConversionStateSchema.nullable(),
  /** What keeps the original off this channel. Empty when it complies. */
  diagnostics: z.array(mediaReadinessDiagnosticSchema),
  /** True when a conversion can bring the original inside every limit. */
  isConvertible: z.boolean(),
});
export type ChannelVideoStatus = z.infer<typeof channelVideoStatusSchema>;
