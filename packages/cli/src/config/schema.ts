import {
  CLOUD_QUALITY_IMAGE_MODEL_KEY,
  CLOUD_QUALITY_VIDEO_MODEL_KEY,
} from '@genfeedai/contracts/constants/lowest-cost-models.constant';
import { z } from 'zod';
import { SAAS_API_URL } from './endpoints';

/** Revocable Better Auth session from `genfeed admin login` (super admins only). */
export const adminSessionSchema = z.object({
  cookieName: z.string(),
  cookieValue: z.string(),
  expiresAt: z.string(),
});

export type AdminSession = z.infer<typeof adminSessionSchema>;

/**
 * Every config write saves the defaults, and no command sets them, so a profile
 * made before 0.9.8 holds the old default rather than a choice. Both of those
 * models are shut down. Any other saved model is kept.
 */
function modelDefault(retiredDefault: string, currentDefault: string) {
  return z
    .string()
    .transform((model) => (model === retiredDefault ? currentDefault : model))
    .default(currentDefault);
}

export const profileSchema = z.object({
  activeBrand: z.string().optional(),
  adminSession: adminSessionSchema.optional(),
  agent: z
    .object({
      lastThreadIdByOrganization: z.record(z.string(), z.string()).default({}),
      model: z.string().optional(),
    })
    .default({ lastThreadIdByOrganization: {} }),
  apiKey: z.string().optional(),
  apiUrl: z.string().url().default(SAAS_API_URL),
  /** Web app origin serving `/oauth/cli`. Derived from `apiUrl` when unset. */
  appUrl: z.string().url().optional(),
  defaults: z
    .object({
      imageModel: modelDefault('imagen-4', CLOUD_QUALITY_IMAGE_MODEL_KEY),
      videoModel: modelDefault('google-veo-3', CLOUD_QUALITY_VIDEO_MODEL_KEY),
    })
    .default({
      imageModel: CLOUD_QUALITY_IMAGE_MODEL_KEY,
      videoModel: CLOUD_QUALITY_VIDEO_MODEL_KEY,
    }),
  organizationId: z.string().optional(),
  role: z.enum(['user', 'admin']).default('user'),
  token: z.string().optional(),
  userId: z.string().optional(),
});

export type Profile = z.infer<typeof profileSchema>;

export const configSchema = z.object({
  activeProfile: z.string().default('default'),
  profiles: z.record(z.string(), profileSchema).default(() => ({
    default: profileSchema.parse({}),
  })),
});

export type Config = z.infer<typeof configSchema>;

export const defaultProfile: Profile = profileSchema.parse({});

export const defaultConfig: Config = configSchema.parse({});
