import {
  ReplyBotActionType,
  ReplyBotPlatform,
  ReplyBotType,
} from '@genfeedai/contracts';
import { DEFAULT_REPLY_BOT_COOLDOWN_MINUTES } from '@genfeedai/contracts/constants';
import { z } from 'zod';

export const replyBotRateLimitsSchema = z.object({
  cooldownMinutes: z
    .number()
    .min(0)
    .max(60)
    .default(DEFAULT_REPLY_BOT_COOLDOWN_MINUTES),
  maxDmsPerDay: z.number().min(0).max(200).default(20),
  maxDmsPerHour: z.number().min(0).max(50).default(5),
  maxRepliesPerDay: z.number().min(1).max(500).default(50),
  maxRepliesPerHour: z.number().min(1).max(100).default(10),
});

export const replyBotDmConfigSchema = z.object({
  context: z.string().max(2000).optional(),
  ctaLink: z.string().max(500).optional(),
  customInstructions: z.string().max(1000).optional(),
  delaySeconds: z.number().min(0).max(3600).default(60),
  enabled: z.boolean().default(false),
  offer: z.string().max(500).optional(),
  template: z.string().max(1000).optional(),
  useAiGeneration: z.boolean().default(true),
});

export const replyBotScheduleSchema = z.object({
  activeDays: z
    .array(
      z.enum([
        'sunday',
        'monday',
        'tuesday',
        'wednesday',
        'thursday',
        'friday',
        'saturday',
      ]),
    )
    .default(['monday', 'tuesday', 'wednesday', 'thursday', 'friday']),
  activeHoursEnd: z
    .string()
    .regex(/^([01]\d|2[0-3]):([0-5]\d)$/)
    .default('17:00'),
  activeHoursStart: z
    .string()
    .regex(/^([01]\d|2[0-3]):([0-5]\d)$/)
    .default('09:00'),
  enabled: z.boolean().default(false),
  timezone: z.string().default('UTC'),
});

export const replyBotFiltersSchema = z.object({
  excludeAuthorIds: z.array(z.string()).default([]),
  excludeAuthors: z.array(z.string()).default([]),
  excludeKeywords: z.array(z.string()).default([]),
  excludeUrls: z.array(z.string()).default([]),
  includeKeywords: z.array(z.string()).default([]),
  languageFilter: z.array(z.string()).default([]),
  maxAgeHours: z.number().min(0).optional(),
  maxFollowers: z.number().min(0).optional(),
  minFollowers: z.number().min(0).default(0),
  minTextLength: z.number().min(0).optional(),
  mustHaveBio: z.boolean().default(false),
});

export const replyBotConfigSchema = z.object({
  actionType: z.nativeEnum(ReplyBotActionType),
  description: z.string().max(500).optional(),
  credentialId: z.string().optional(),
  dmConfig: replyBotDmConfigSchema.optional(),
  filters: replyBotFiltersSchema.optional(),
  isActive: z.boolean().default(false),
  monitoredAccountIds: z.array(z.string()).default([]),
  name: z.string().min(1, 'Name is required').max(100),
  platform: z.nativeEnum(ReplyBotPlatform),
  rateLimits: replyBotRateLimitsSchema.default({
    cooldownMinutes: DEFAULT_REPLY_BOT_COOLDOWN_MINUTES,
    maxDmsPerDay: 20,
    maxDmsPerHour: 5,
    maxRepliesPerDay: 50,
    maxRepliesPerHour: 10,
  }),
  replyInstructions: z.string().optional(),
  replyTone: z.string().optional(),
  schedule: replyBotScheduleSchema.optional(),
  type: z.nativeEnum(ReplyBotType),
});

export type ReplyBotConfigSchema = z.infer<typeof replyBotConfigSchema>;
export type ReplyBotRateLimitsSchema = z.infer<typeof replyBotRateLimitsSchema>;
export type ReplyBotDmConfigSchema = z.infer<typeof replyBotDmConfigSchema>;
export type ReplyBotScheduleSchema = z.infer<typeof replyBotScheduleSchema>;
export type ReplyBotFiltersSchema = z.infer<typeof replyBotFiltersSchema>;
