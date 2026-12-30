import { z } from 'zod';
import { PostVisibility } from '../..';
import type {
  ChannelValidationIssue,
  ValidateChannelTargetSettingsInput,
} from './channel-capabilities.contract';
import type { ChannelSettingDefinition } from './channel-setting-validation.contract';
import { tiktokAuthorizedSignalsSnapshotSchema } from './tiktok-authorized-signals.contract';

export const TIKTOK_PRIVACY_OPTIONS = [
  { label: 'Everyone', value: 'public', providerValue: 'PUBLIC_TO_EVERYONE' },
  {
    label: 'Followers',
    value: 'followers',
    providerValue: 'FOLLOWER_OF_CREATOR',
  },
  {
    label: 'Friends',
    value: 'friends',
    providerValue: 'MUTUAL_FOLLOW_FRIENDS',
  },
  { label: 'Only me', value: 'private', providerValue: 'SELF_ONLY' },
] as const;

/** TikTok target setting that labels a post as AI-generated. */
export const TIKTOK_AI_GENERATED_SETTING_KEY = 'aiGenerated';

/**
 * The catalog entry for the AI label. On by default because what Genfeed
 * publishes is generated in Genfeed; turn it off for a real video or photo
 * you uploaded. TikTok's inbox hand-off for videos documents no such flag,
 * so a video sent to the TikTok app carries none.
 */
export const TIKTOK_AI_GENERATED_SETTING: ChannelSettingDefinition = {
  defaultValue: true,
  description:
    'Sends the AI-generated label (is_aigc) to TikTok. Turn it off for a real video or photo you uploaded.',
  key: TIKTOK_AI_GENERATED_SETTING_KEY,
  label: 'Label as AI-generated',
  type: 'boolean',
};

/** TikTok target setting that records where the creator sent the post. */
export const TIKTOK_DELIVERY_MODE_SETTING_KEY = 'deliveryMode';

/** The creator finishes the video in the TikTok app, so nothing posts publicly. */
export const TIKTOK_DELIVERY_MODE_APP = 'tiktok_app';

/**
 * The delivery the creator chose with the publish action, kept on the target
 * so a retry and a scheduled sweep send the post the same way. Absent means a
 * direct post. The publish actions set and clear it; it is not a form field.
 */
export const TIKTOK_DELIVERY_MODE_SETTING: ChannelSettingDefinition = {
  description:
    "Set by the publish action. TikTok app delivery sends the video to the creator's TikTok Inbox instead of posting it.",
  key: TIKTOK_DELIVERY_MODE_SETTING_KEY,
  label: 'Delivery',
  options: [
    { label: 'Direct post', value: 'direct' },
    { label: 'TikTok app Inbox', value: TIKTOK_DELIVERY_MODE_APP },
  ],
  type: 'select',
};

/**
 * The audience a TikTok post's Privacy setting limits it to: private for
 * Followers, Friends and Only me, nothing for Everyone or an unset value, so
 * the post keeps the audience it asked for. Followers and Friends are not
 * public, so the public Genfeed profile must not list them.
 */
export function tikTokAppliedVisibility(
  targetSettings: unknown,
): PostVisibility | undefined {
  const privacyLevel =
    targetSettings && typeof targetSettings === 'object'
      ? (targetSettings as Record<string, unknown>).privacyLevel
      : undefined;
  const selected = TIKTOK_PRIVACY_OPTIONS.find(
    (option) => option.value === privacyLevel,
  );
  return selected && selected.value !== 'public'
    ? PostVisibility.PRIVATE
    : undefined;
}

const capabilitiesSchema = z.object({
  creatorNickname: z.string().min(1),
  creatorUsername: z.string().min(1),
  privacyLevelOptions: z.array(z.string().min(1)).min(1),
  commentDisabled: z.boolean(),
  duetDisabled: z.boolean(),
  stitchDisabled: z.boolean(),
  maxVideoPostDurationSeconds: z.number().positive(),
});

export type TikTokPublishingCapabilities = z.infer<typeof capabilitiesSchema>;

export function readTikTokPublishingCapabilities(
  warmupSignals: unknown,
): TikTokPublishingCapabilities | null {
  const parsed = z
    .object({ tiktokAuthorized: tiktokAuthorizedSignalsSnapshotSchema })
    .safeParse(warmupSignals);
  if (!parsed.success) return null;
  const snapshot = parsed.data.tiktokAuthorized;
  const evidence = snapshot.evidence.find(
    (item) => item.key === 'creator-capabilities-snapshot',
  );
  if (
    evidence?.status !== 'available' ||
    evidence.observedAt !== snapshot.refreshAttemptedAt
  )
    return null;
  const result = capabilitiesSchema.safeParse(evidence.value);
  return result.success ? result.data : null;
}

/**
 * How old TikTok's stored answer may be when a post is booked. Booking asks
 * TikTok again at most every five minutes per account, so this leaves room for
 * the booking itself and no more.
 */
export const TIKTOK_PRIVACY_OPTIONS_MAX_AGE_MS = 10 * 60 * 1000;

/**
 * The privacy levels TikTok last reported for this account, or null when there
 * is no recent answer (never asked, TikTok unreachable, permission missing).
 */
export function readRecentTikTokPrivacyOptions(
  credential: { id: string; warmupSignals: unknown },
  now: number = Date.now(),
): string[] | null {
  const parsed = z
    .object({ tiktokAuthorized: tiktokAuthorizedSignalsSnapshotSchema })
    .safeParse(credential.warmupSignals);
  if (!parsed.success) return null;
  const snapshot = parsed.data.tiktokAuthorized;
  if (snapshot.credentialId !== credential.id) return null;
  const evidence = snapshot.evidence.find(
    (item) => item.key === 'creator-capabilities-snapshot',
  );
  if (evidence?.status !== 'available' || !evidence.observedAt) return null;
  if (now - Date.parse(evidence.observedAt) > TIKTOK_PRIVACY_OPTIONS_MAX_AGE_MS)
    return null;
  const options = evidence.value?.privacyLevelOptions;
  return options?.length ? options : null;
}

/** Whether the post goes to the creator's TikTok Inbox, which takes no post settings. */
export function isTikTokAppDelivery(
  settings: Record<string, unknown> | null | undefined,
): boolean {
  return (
    settings?.[TIKTOK_DELIVERY_MODE_SETTING_KEY] === TIKTOK_DELIVERY_MODE_APP
  );
}

function privacyLabel(value: unknown): string {
  return (
    TIKTOK_PRIVACY_OPTIONS.find((option) => option.value === value)?.label ??
    'the chosen privacy status'
  );
}

/** Names the chosen level and the allowed ones in the words the form uses. */
export function describeTikTokPrivacyRefusal(
  privacyLevel: unknown,
  privacyOptions: readonly string[],
): string {
  const allowed = TIKTOK_PRIVACY_OPTIONS.filter((option) =>
    privacyOptions.includes(option.providerValue),
  ).map((option) => option.label);
  return [
    `TikTok does not allow "${privacyLabel(privacyLevel)}" for this account.`,
    allowed.length > 0
      ? `It allows: ${allowed.join(', ')}. Choose one of these and try again.`
      : 'It allows none of the privacy settings Genfeed supports.',
  ].join(' ');
}

/** The warning for a booking made while TikTok could not say what it allows. */
export function describeTikTokPrivacyUnchecked(privacyLevel: unknown): string {
  return `We could not check with TikTok whether this account may post to "${privacyLabel(privacyLevel)}". It is checked again just before posting, and the post is not sent if TikTok refuses it.`;
}

export function validateTikTokPublishingSettings(
  settings: Record<string, unknown>,
  privacyOptions?: readonly string[],
): string[] {
  const issues: string[] = [];
  const selected = TIKTOK_PRIVACY_OPTIONS.find(
    (option) => option.value === settings.privacyLevel,
  );
  if (!selected) issues.push('Choose a TikTok privacy status.');
  else if (privacyOptions && !privacyOptions.includes(selected.providerValue))
    issues.push(
      describeTikTokPrivacyRefusal(settings.privacyLevel, privacyOptions),
    );
  if (settings.musicUsageAccepted !== true)
    issues.push('Confirm TikTok’s Music Usage Confirmation before posting.');
  if (settings.commercialContent === true) {
    if (settings.yourBrand !== true && settings.brandedContent !== true)
      issues.push('Choose Your brand, Branded content, or both.');
    if (settings.brandedContent === true && settings.privacyLevel === 'private')
      issues.push('Branded content cannot be private.');
  }
  return issues;
}

/**
 * TikTok's posting rules for a target that is about to be booked or sent. A
 * video sent to the TikTok app carries none of these settings: the creator
 * chooses them there, so they never hold it back.
 */
export function validateTikTokTarget(
  input: Pick<
    ValidateChannelTargetSettingsInput,
    'publishMode' | 'settings' | 'tiktokPrivacyOptions'
  >,
): { errors: ChannelValidationIssue[]; warnings: ChannelValidationIssue[] } {
  const settings = input.settings ?? {};
  if (input.publishMode === 'draft' || isTikTokAppDelivery(settings))
    return { errors: [], warnings: [] };
  const issues = validateTikTokPublishingSettings(
    settings,
    input.tiktokPrivacyOptions ?? undefined,
  );
  return {
    errors:
      issues.length > 0
        ? [
            {
              code: 'channel_target.tiktok_consent_required',
              field: 'settings',
              message: issues.join(' '),
              severity: 'error',
            },
          ]
        : [],
    warnings:
      input.tiktokPrivacyOptions === null && settings.privacyLevel
        ? [
            {
              code: 'channel_target.tiktok_privacy_unchecked',
              field: 'settings.privacyLevel',
              message: describeTikTokPrivacyUnchecked(settings.privacyLevel),
              severity: 'warning',
            },
          ]
        : [],
  };
}
