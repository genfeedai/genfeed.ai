import type { ActivityMessageFormatter } from '@genfeedai/contracts';
import {
  ActivityKey,
  ActivityKeys,
  ChargeOutputState,
  formatActivityMessage as formatEnglishActivityMessage,
  getActivityLifecycleStatus,
  getActivityMessageDescriptor,
  getCreditActivityChangeDescriptor,
  getCreditActivityMessageDescriptor,
  getCreditActivitySourceLabel,
  IngredientCategory,
  isCompletedMediaGenerationKey,
  isPlatform,
  Platform,
  parseActivityKey,
  parseCreditActivityValue,
  parsePostTransition,
} from '@genfeedai/contracts';
import {
  APP_ROUTES,
  createArtifactEditorRoute,
  createLibraryAssetRoute,
  getConnectorsLandingPath,
} from '@genfeedai/contracts/constants';
import type {
  IActivity,
  IActivityPopulated,
  IIngredient,
} from '@genfeedai/contracts/interfaces';
import { formatShortDate } from '@genfeedai/helpers/formatting/date/short-date.helper';
import {
  isImageIngredient,
  isVideoIngredient,
} from '@genfeedai/helpers/media/ingredient-type.helper';
import {
  classifyGenerationFailure,
  type GenerationFailureReason,
} from '@genfeedai/utils/media/generation-failure.util';
import { htmlToPlainLines } from '@/lib/text/html-to-plain-line';

const SAFE_IDENTIFIER_PATTERN = /^[a-zA-Z0-9_-]+$/;
const PUBLISHED_ACTIVITY_PATTERN = /Published to (\w+):\s*(https?:\/\/\S+)/i;

/**
 * Background / media-ish tasks that show progress UI.
 * Prefer lifecycle parsing over enumerating every key when possible.
 */
const BACKGROUND_TASK_KEYS = [
  ActivityKeys.video.generate.processing,
  ActivityKeys.video.generate.completed,
  ActivityKeys.video.generate.finished,
  ActivityKeys.video.generate.failed,
  ActivityKeys.image.generate.processing,
  ActivityKeys.image.generate.completed,
  ActivityKeys.image.generate.failed,
  ActivityKeys.music.generate.processing,
  ActivityKeys.music.generate.completed,
  ActivityKeys.music.generate.failed,
  ActivityKeys.post.generate.completed,
  ActivityKeys.post.generate.created,
  ActivityKeys.post.generate.scheduled,
  ActivityKeys.post.generate.published,
  ActivityKeys.post.generate.failed,
  ActivityKeys.model.train.created,
  ActivityKeys.model.train.completed,
  ActivityKeys.model.train.failed,
  ActivityKeys.article.generate.processing,
  ActivityKeys.article.generate.completed,
  ActivityKeys.article.generate.failed,
] as const;

const CREDIT_ACTIVITY_KEYS = [
  ActivityKeys.credits.add,
  ActivityKeys.credits.remove,
  ActivityKeys.credits.removeAll,
  ActivityKeys.credits.reset,
] as const;

function isCreditActivity(key: string): boolean {
  return (CREDIT_ACTIVITY_KEYS as readonly string[]).includes(key);
}

export function getActivitySourceLabel(
  source: string | undefined,
): string | undefined {
  return getCreditActivitySourceLabel(source);
}

const TOKEN_WORD_BOUNDARY_PATTERN = /[-_\s]+|(?<=[a-z0-9])(?=[A-Z])/u;

/**
 * Reads a wire token as words: `breakout-remix-offered` becomes
 * "Breakout remix offered" and `BreakoutResponse` becomes "Breakout response".
 * For the facts an operator reads, never an id.
 */
export function humanizeActivityToken(
  token: string | null | undefined,
): string | undefined {
  const words = (token ?? '')
    .split(TOKEN_WORD_BOUNDARY_PATTERN)
    .filter(Boolean)
    .map((word) => word.toLowerCase());
  if (!words.length) return undefined;
  const sentence = words.join(' ');
  return sentence.charAt(0).toUpperCase() + sentence.slice(1);
}

export function parseActivityValue(
  value: string,
): Record<string, unknown> | null {
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}

export function isBackgroundTask(activity: IActivity): boolean {
  if ((BACKGROUND_TASK_KEYS as readonly string[]).includes(activity.key)) {
    return true;
  }
  // New media keys with standard lifecycle suffixes still count.
  const { subject, lifecycle } = parseActivityKey(activity.key);
  const mediaSubjects = new Set([
    'image',
    'video',
    'music',
    'voice',
    'article',
    'post',
    'prompt',
    'avatar',
    'asset',
    'workflow',
    'model',
    'newsletter',
  ]);
  return (
    mediaSubjects.has(subject) &&
    (lifecycle === 'processing' ||
      lifecycle === 'completed' ||
      lifecycle === 'failed' ||
      lifecycle === 'created' ||
      lifecycle === 'scheduled' ||
      lifecycle === 'published')
  );
}

export function getBackgroundTaskStatus(
  key: string,
): 'processing' | 'completed' | 'failed' | 'pending' {
  return getActivityLifecycleStatus(key);
}

function getResultTypeFromActivityKey(
  key: string,
): IngredientCategory | undefined {
  const { subject } = parseActivityKey(key);
  switch (subject) {
    case 'video':
      return IngredientCategory.VIDEO;
    case 'image':
    case 'avatar':
      return IngredientCategory.IMAGE;
    case 'music':
      return IngredientCategory.MUSIC;
    default:
      return undefined;
  }
}

/** The one asset a credit charge paid for, when the API could resolve it. */
function getChargeOutput(activity: IActivity): IIngredient | undefined {
  return activity.chargeOutputState === ChargeOutputState.AVAILABLE
    ? (activity as IActivityPopulated).ingredient
    : undefined;
}

/**
 * The signed file URL of a charge's asset. The ingredient model falls back to a
 * URL built from its id, so an asset the API signed no file for has none here.
 */
function getChargeFileUrl(activity: IActivity): string | undefined {
  const output = getChargeOutput(activity);
  return output?.cdnUrl ? getIngredientFileUrl(output) : undefined;
}

function getIngredientFileUrl(
  ingredient: IIngredient | undefined,
): string | undefined {
  const url = ingredient?.ingredientUrl;
  return url && !url.includes('/placeholders/') ? url : undefined;
}

/** Why a charge has no media to show; undefined when it has, or never would. */
export function getChargeOutputNotice(
  activity: IActivity,
): 'deleted' | 'multiple' | 'unavailable' | undefined {
  switch (activity.chargeOutputState) {
    case ChargeOutputState.DELETED:
      return 'deleted';
    case ChargeOutputState.MULTIPLE:
      return 'multiple';
    case ChargeOutputState.UNAVAILABLE:
      return 'unavailable';
    case ChargeOutputState.AVAILABLE:
      return getChargeFileUrl(activity) ? undefined : 'unavailable';
    default:
      return undefined;
  }
}

/**
 * What kind of media an activity's thumbnail shows: the kind of the asset a
 * charge paid for, the kind its key names, or, for a post folded into one row,
 * the kind of the post's first media.
 */
export function getActivityResultType(
  activity: IActivity,
): IngredientCategory | undefined {
  const output = getChargeOutput(activity);
  if (output) {
    if (isVideoIngredient(output)) return IngredientCategory.VIDEO;
    if (isImageIngredient(output)) return IngredientCategory.IMAGE;
    return output.category;
  }
  const fromKey = getResultTypeFromActivityKey(activity.key);
  if (fromKey || !activity.postGroup) return fromKey;
  const category = (
    (activity as IActivityPopulated).ingredient?.category ?? ''
  ).toLowerCase();
  if (category === 'video') return IngredientCategory.VIDEO;
  if (category === 'image') return IngredientCategory.IMAGE;
  return undefined;
}

/** "Scheduled → Publishing → Published": the states a post went through. */
export function getPostTrail(activity: IActivity): string | undefined {
  const steps = activity.postGroup?.steps;
  if (!steps?.length) return undefined;
  return [steps[0].from, ...steps.map((step) => step.to)]
    .map((state) => humanizeActivityToken(state) ?? state)
    .join(' → ');
}

/** The live post behind a post row that has gone out, when the API knows it. */
export function getPostGroupLink(
  activity: IActivity,
): { platform: Platform; url: string } | undefined {
  const { preview, postGroup } = activity;
  if (postGroup?.status !== 'published' || !preview?.url) return undefined;
  return isPlatform(preview.platform)
    ? { platform: preview.platform, url: preview.url }
    : undefined;
}

/** The fields a preview needs; an inbox alert's activity carries only these. */
export type ActivityMediaSource = {
  entityId?: string | null;
  key: string;
  value?: string | null;
};

export function getActivityAssetId(
  activity: ActivityMediaSource,
  parsed: Record<string, unknown> | null = parseActivityValue(
    activity.value ?? '',
  ),
): string | undefined {
  if (typeof parsed?.resultId === 'string' && parsed.resultId) {
    return parsed.resultId;
  }
  if (typeof parsed?.ingredientId === 'string' && parsed.ingredientId) {
    return parsed.ingredientId;
  }
  return activity.entityId || undefined;
}

/**
 * Preview URL for an activity thumbnail: the populated ingredient's signed URL
 * or an explicit media URL. Nothing is derived from an id.
 */
export function getActivityMediaPreviewUrl(
  activity: ActivityMediaSource | IActivity,
  options: {
    getPreviewUrl?: (
      ingredient: Record<string, unknown>,
      category: IngredientCategory,
    ) => string | undefined;
    parsedMediaUrl?: string;
    /** Accepted for callers that still pass it; no URL is derived from it. */
    resultId?: string;
    resultType?: IngredientCategory;
    status?: 'processing' | 'completed' | 'failed' | 'pending';
  } = {},
): string | undefined {
  const resultType =
    options.resultType ?? getResultTypeFromActivityKey(activity.key);
  if (
    'chargeOutputState' in activity &&
    activity.chargeOutputState &&
    resultType !== IngredientCategory.VIDEO
  ) {
    return resultType === IngredientCategory.IMAGE
      ? getChargeFileUrl(activity)
      : undefined;
  }
  const populated = (activity as Partial<IActivityPopulated>).ingredient;
  if (populated && resultType && options.getPreviewUrl) {
    const fromIngredient = options.getPreviewUrl(
      populated as unknown as Record<string, unknown>,
      resultType,
    );
    if (fromIngredient) {
      return fromIngredient;
    }
  }

  if (options.parsedMediaUrl) {
    return options.parsedMediaUrl;
  }

  const parsed = parseActivityValue(activity.value ?? '');
  if (typeof parsed?.url === 'string' && parsed.url) {
    return parsed.url;
  }
  if (
    activity.value &&
    (activity.value.includes('/images/') || activity.value.includes('/videos/'))
  ) {
    return activity.value;
  }

  if ((options.status ?? getBackgroundTaskStatus(activity.key)) === 'failed') {
    return undefined;
  }

  // Stored media is served through signed URLs the API puts on the populated
  // ingredient. A CDN path derived from the id points at no object (403), so a
  // row with no populated ingredient shows no preview.
  return undefined;
}

export function getActivityIngredientPreviewUrl(
  ingredient: Record<string, unknown>,
  category: IngredientCategory,
): string | undefined {
  if (
    category === IngredientCategory.VIDEO &&
    typeof ingredient.id === 'string'
  ) {
    // Only the signed URL the API returned is usable; never derive one from
    // the id, because thumbnails are stored under random keys.
    const thumbnail = ingredient.thumbnailUrl;
    return typeof thumbnail === 'string' &&
      !thumbnail.includes('/placeholders/')
      ? thumbnail
      : undefined;
  }
  if (category === IngredientCategory.IMAGE) {
    return typeof ingredient.ingredientUrl === 'string'
      ? ingredient.ingredientUrl
      : undefined;
  }
  return undefined;
}

export function getActivityVideoUrl(activity: IActivity): string | undefined {
  if (activity.chargeOutputState) {
    return getActivityResultType(activity) === IngredientCategory.VIDEO
      ? getChargeFileUrl(activity)
      : undefined;
  }
  if (
    getResultTypeFromActivityKey(activity.key) !== IngredientCategory.VIDEO ||
    getBackgroundTaskStatus(activity.key) !== 'completed'
  )
    return undefined;
  return getIngredientFileUrl((activity as IActivityPopulated).ingredient);
}

const AUDIO_CATEGORIES: ReadonlySet<IngredientCategory | undefined> = new Set([
  IngredientCategory.AUDIO,
  IngredientCategory.MUSIC,
  IngredientCategory.VOICE,
]);

/** The sound a credit charge paid for, from its signed URL. */
export function getActivityAudioUrl(activity: IActivity): string | undefined {
  return AUDIO_CATEGORIES.has(getChargeOutput(activity)?.category)
    ? getChargeFileUrl(activity)
    : undefined;
}

/** A generation is one row with both lifecycle timestamps and its output. */
export function getActivityLifecycleText(
  activity: IActivity,
): string | undefined {
  const { subject, operation } = parseActivityKey(activity.key);
  if (
    !['image', 'video', 'music', 'voice'].includes(subject) ||
    operation !== 'generate'
  )
    return undefined;
  const value = parseActivityValue(activity.value);
  const start =
    typeof value?.startedAt === 'string' ? value.startedAt : activity.createdAt;
  const finish =
    typeof value?.completedAt === 'string' ? value.completedAt : undefined;
  const parts: string[] = [];
  if (start && Number.isFinite(new Date(start).getTime()))
    parts.push(`Started ${formatShortDate(start, { timeZone: 'UTC' })} UTC`);
  if (finish && Number.isFinite(new Date(finish).getTime()))
    parts.push(`Finished ${formatShortDate(finish, { timeZone: 'UTC' })} UTC`);
  return parts.length ? parts.join(' · ') : undefined;
}

/**
 * Credits a generation was charged, stamped on its activity when it settled.
 * A row that stands for its charges shows them in any state: the charges have
 * no row of their own. The id list is empty when the reader may read none of
 * the charges; the total still stands.
 */
export function getGenerationCreditAmount(
  activity: Pick<IActivity, 'foldedActivityIds' | 'key' | 'value'>,
): number | null {
  if (
    !isCompletedMediaGenerationKey(activity.key) &&
    !activity.foldedActivityIds
  )
    return null;
  const credits = parseActivityValue(activity.value ?? '')?.credits;
  return typeof credits === 'number' && Number.isFinite(credits) && credits > 0
    ? credits
    : null;
}

export function getActivityCreditAmount(
  activity: Pick<IActivity, 'value'>,
): number | null {
  return parseCreditActivityValue(activity.value).amount;
}

/**
 * Human-readable activity line.
 *
 * Catalog templates own copy. Never prefer stored/model labels — those used to
 * dump wire keys (`image-failed`) and JSON payloads (`Image {ingredientId…}`).
 */
export function getActivityDescription(
  activity: IActivity,
  formatActivityMessage: ActivityMessageFormatter = formatEnglishActivityMessage,
): string {
  const key = activity.key?.trim() ?? '';

  // A post's events are folded into one row; it reads as the post itself.
  // Post copy is stored as editor HTML, so it is flattened to plain text first.
  const postText = activity.postGroup
    ? htmlToPlainLines(activity.preview?.text)
    : undefined;
  if (postText) {
    return postText.split('\n')[0];
  }

  if (key === ActivityKey.POST_GENERATED) {
    const parsed = parseActivityValue(activity.value ?? '');
    const fromValue =
      (typeof parsed?.description === 'string' && parsed.description) ||
      (typeof parsed?.label === 'string' && parsed.label);
    const plainFromValue = fromValue ? htmlToPlainLines(fromValue) : '';
    if (plainFromValue && !plainFromValue.startsWith('{')) {
      return plainFromValue;
    }
  }

  if (isCreditActivity(key)) {
    return formatActivityMessage(
      getCreditActivityMessageDescriptor(key, activity.value, activity.source),
    );
  }

  if (key) {
    return formatActivityMessage(
      getActivityMessageDescriptor(key, activity.value),
    );
  }

  const sourceLabel = activity.source
    ? getActivitySourceLabel(activity.source)
    : undefined;
  if (sourceLabel) {
    return sourceLabel;
  }

  return 'Activity recorded';
}

const MEDIA_SUBJECTS = new Set([
  'audio',
  'avatar',
  'image',
  'music',
  'video',
  'voice',
]);

export function getActivityDetailText(
  activity: IActivity,
  formatGenerationFailure?: (reason: GenerationFailureReason) => string,
): string | undefined {
  const value = activity.value?.trim();
  if (!value) {
    return undefined;
  }
  if (isCreditActivity(activity.key) || value.startsWith('Published to')) {
    return undefined;
  }
  // Compact rows retain a readable cause; raw provider diagnostics remain
  // in the explicit detail panel rather than the main feed.
  const parsed = parseActivityValue(value);
  const { subject, lifecycle } = parseActivityKey(activity.key);
  if (MEDIA_SUBJECTS.has(subject) && lifecycle === 'failed') {
    const rawError = typeof parsed?.error === 'string' ? parsed.error : value;
    return formatGenerationFailure?.(classifyGenerationFailure(rawError));
  }
  if (parsed) {
    const error =
      typeof parsed.error === 'string' ? parsed.error.trim() : undefined;
    if (error) {
      return error;
    }
    return undefined;
  }
  if (value.includes('/images/') || value.includes('/videos/')) {
    return undefined;
  }
  // Media, post and article activities store the record id as their value;
  // that is a reference, not readable detail.
  if (
    value === activity.entityId ||
    ((MEDIA_SUBJECTS.has(subject) || ['article', 'post'].includes(subject)) &&
      SAFE_IDENTIFIER_PATTERN.test(value))
  ) {
    return undefined;
  }
  return value;
}

export function getActivityDestinationPath(
  activity: IActivity,
): string | undefined {
  const value = parseActivityValue(activity.value);
  if (typeof value?.href === 'string' && value.href.startsWith('/')) {
    return value.href;
  }

  // A charge opens the asset it paid for.
  const output = getChargeOutput(activity);
  if (output) {
    return createLibraryAssetRoute(output.category, output.id);
  }

  const { subject } = parseActivityKey(activity.key);
  // Social account events use the integration subject (`integration-social-*`),
  // including legacy rows that have no brand scope. Both land on the brand's Socials.
  if (subject === 'social' || subject === 'integration') {
    return getConnectorsLandingPath('socials');
  }

  const entityModel = activity.entityModel?.toLowerCase();
  const id =
    activity.entityId ||
    (typeof value?.resultId === 'string' ? value.resultId : undefined) ||
    (typeof value?.ingredientId === 'string'
      ? value.ingredientId
      : undefined) ||
    (['article', 'post'].includes(subject) &&
    SAFE_IDENTIFIER_PATTERN.test(activity.value)
      ? activity.value
      : undefined);

  if (id && (entityModel === 'ingredient' || MEDIA_SUBJECTS.has(subject))) {
    return createLibraryAssetRoute(
      activity.source === 'avatar-generate' ? 'AVATAR' : subject,
      id,
    );
  }
  if (id && (entityModel === 'article' || subject === 'article')) {
    return createArtifactEditorRoute('article', encodeURIComponent(id));
  }
  if (id && (entityModel === 'post' || subject === 'post')) {
    return createArtifactEditorRoute('post', encodeURIComponent(id));
  }
  if (id && entityModel === 'workflow') {
    return `${APP_ROUTES.AUTOMATION.WORKFLOWS}/${encodeURIComponent(id)}`;
  }
  // Workflow and agent run outcomes point at the run, where its error lives.
  if (id && entityModel === 'workflowexecution') {
    return `${APP_ROUTES.AUTOMATION.RUNS}/${encodeURIComponent(id)}`;
  }
  if (MEDIA_SUBJECTS.has(subject)) {
    return createLibraryAssetRoute(
      activity.source === 'avatar-generate' ? 'AVATAR' : subject,
    );
  }
  return undefined;
}

export function parsePostActivityValue(
  value: string,
): { platform?: Platform; url?: string } | null {
  try {
    const parsed = JSON.parse(value);
    if (parsed.platform && parsed.url) {
      return { platform: parsed.platform, url: parsed.url };
    }
  } catch {
    // Fall through to string parsing
  }

  const match = value.match(PUBLISHED_ACTIVITY_PATTERN);
  if (match) {
    const platformStr = match[1].toLowerCase();
    const url = match[2];
    const platformMap: Record<string, Platform> = {
      facebook: Platform.FACEBOOK,
      instagram: Platform.INSTAGRAM,
      linkedin: Platform.LINKEDIN,
      medium: Platform.MEDIUM,
      pinterest: Platform.PINTEREST,
      reddit: Platform.REDDIT,
      tiktok: Platform.TIKTOK,
      twitter: Platform.TWITTER,
      x: Platform.TWITTER,
      youtube: Platform.YOUTUBE,
    };
    return { platform: platformMap[platformStr], url };
  }

  return null;
}

/**
 * The status badge an activity shows, whatever its kind. A post transition
 * shows the state the post moved to; an audit row that carries no status
 * returns an empty string, so the cell shows a dash instead of "pending".
 */
export function getActivityStatus(activity: IActivity): string {
  if (activity.postGroup) {
    return activity.postGroup.status.toLowerCase();
  }
  if (isBackgroundTask(activity)) {
    return getBackgroundTaskStatus(activity.key);
  }
  if (isCreditActivity(activity.key)) {
    return 'completed';
  }
  if (activity.key === ActivityKey.POST_LIFECYCLE_TRANSITION) {
    return parsePostTransition(activity.value)?.to.toLowerCase() ?? '';
  }
  return activity.status || '';
}

/** "ran 1m 42s" from a run's own timestamps, or null when it has no run. */
export function getActivityRunDuration(activity: IActivity): string | null {
  const fields = getActivityValueFields(activity);
  const start = fields.startedAt ? new Date(fields.startedAt).getTime() : NaN;
  const end = fields.completedAt ? new Date(fields.completedAt).getTime() : NaN;
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) {
    return null;
  }
  const totalSeconds = Math.round((end - start) / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  if (hours) return `${hours}h ${minutes}m`;
  if (minutes) return `${minutes}m ${seconds}s`;
  return `${seconds}s`;
}

/** HH:MM in UTC, the clock every admin row is read against. */
export function formatActivityClock(createdAt: string | undefined): string {
  const date = new Date(createdAt ?? '');
  return Number.isFinite(date.getTime())
    ? date.toISOString().slice(11, 16)
    : '—';
}

/** The UTC calendar day a row belongs to, as YYYY-MM-DD. */
export function getActivityDayKey(createdAt: string | undefined): string {
  const date = new Date(createdAt ?? '');
  return Number.isFinite(date.getTime())
    ? date.toISOString().slice(0, 10)
    : 'unknown';
}

/** "Today · Mon, Nov 2 · UTC", "Yesterday · …", then "Sun, Nov 1 · UTC". */
export function formatActivityDayHeading(
  dayKey: string,
  now: Date = new Date(),
): string {
  if (dayKey === 'unknown') return 'Unknown date';
  const day = new Date(`${dayKey}T00:00:00Z`);
  const label = day.toLocaleDateString('en-US', {
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
    weekday: 'short',
  });
  const dayMs = 86_400_000;
  const todayKey = now.toISOString().slice(0, 10);
  const yesterdayKey = new Date(now.getTime() - dayMs)
    .toISOString()
    .slice(0, 10);
  if (dayKey === todayKey) return `Today · ${label} · UTC`;
  if (dayKey === yesterdayKey) return `Yesterday · ${label} · UTC`;
  return `${label} · UTC`;
}

/** The credit movement an activity records, or null when it has none. */
function getActivityCreditsChange(
  activity: IActivity,
): ReturnType<typeof getCreditActivityChangeDescriptor> | null {
  if (isCreditActivity(activity.key)) {
    return getCreditActivityChangeDescriptor(activity.key, activity.value);
  }
  const generationCredits = getGenerationCreditAmount(activity);
  return generationCredits === null
    ? null
    : getCreditActivityChangeDescriptor(
        ActivityKey.CREDITS_REMOVE,
        JSON.stringify({ value: generationCredits }),
      );
}

/**
 * The credit movement as a bare signed number ("−4", "+20"), for places that
 * name the column already and do not want the unit spelled out. Null when the
 * event moves no credits.
 */
export function getActivityCreditsDelta(activity: IActivity): string | null {
  const change = getActivityCreditsChange(activity);
  if (!change) return null;
  const { amount, creditCategory } = change.params;
  switch (creditCategory) {
    case 'byok_usage':
      return null;
    case 'reset':
      return String(amount);
    case 'add':
    case 'refund':
    case 'rollover':
    case 'transfer_in':
      return `+${amount}`;
    default:
      return `\u2212${amount}`;
  }
}

export interface ActivityValueFields {
  /** Why it failed, when it did. */
  error?: string;
  resultId?: string;
  resultType?: string;
  startedAt?: string;
  completedAt?: string;
  /** The live post on its network, for published posts. */
  post?: { platform: Platform; url: string };
  /** The stored value, pretty-printed when it is JSON. */
  raw: string;
}

/** The readable parts of an activity's stored value, for the admin detail view. */
export function getActivityValueFields(
  activity: Pick<IActivity, 'value'>,
): ActivityValueFields {
  const value = activity.value ?? '';
  const parsed = parseActivityValue(value);
  const text = (field: unknown): string | undefined =>
    typeof field === 'string' && field.trim() ? field.trim() : undefined;
  const post = parsePostActivityValue(value);
  return {
    completedAt: text(parsed?.completedAt),
    error: text(parsed?.error),
    post:
      post?.platform && post.url
        ? { platform: post.platform, url: post.url }
        : undefined,
    raw: parsed ? JSON.stringify(parsed, null, 2) : value,
    resultId: text(parsed?.resultId) ?? text(parsed?.ingredientId),
    resultType: text(parsed?.resultType),
    startedAt: text(parsed?.startedAt),
  };
}
