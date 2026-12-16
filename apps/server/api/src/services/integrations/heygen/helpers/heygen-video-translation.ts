import { HEYGEN_API_ORIGIN } from '@api/services/integrations/heygen/helpers/heygen-video';
import type { ContentLanguage } from '@genfeedai/contracts/api-types/contracts/content-language.contract';

/**
 * HeyGen Video Translation: a source video dubbed and lip-synced into another
 * language. Shapes come from HeyGen's public API reference
 * (`POST /v3/video-translations`, `GET /v3/video-translations/{id}`). One
 * request may name several languages and returns one id per language; we send
 * one language per request, so a failure or a charge belongs to one output.
 *
 * The reference does not state a price, how long the finished URL lives, or a
 * limit on the length, size or resolution of the source.
 */
export const HEYGEN_VIDEO_TRANSLATION_PATH = '/v3/video-translations';

/**
 * A translation is read back from its own endpoint, so its stored external id
 * says which one: `heygen-translation:<id>`. Any other HeyGen id is
 * a video, read from the endpoint that rendered it.
 */
const TRANSLATION_REF_PREFIX = 'heygen-translation:';

/** HeyGen takes language names, not codes. Names without a region are not premium. */
const HEYGEN_LANGUAGE_NAMES: Readonly<Record<ContentLanguage, string>> = {
  ar: 'Arabic',
  de: 'German',
  en: 'English',
  es: 'Spanish',
  fr: 'French',
  hi: 'Hindi',
  it: 'Italian',
  ja: 'Japanese',
  ko: 'Korean',
  nl: 'Dutch',
  pl: 'Polish',
  pt: 'Portuguese',
  tr: 'Turkish',
  zh: 'Chinese',
};

export interface HeyGenVideoTranslationBody {
  output_languages: [string];
  video: { type: 'url'; url: string };
}

export function buildHeyGenVideoTranslationBody(input: {
  language: ContentLanguage;
  videoUrl: string;
}): HeyGenVideoTranslationBody {
  const url = input.videoUrl.trim();
  if (!url.startsWith('https://')) {
    throw new Error('HeyGen Video Translation needs an https video URL.');
  }
  return {
    output_languages: [HEYGEN_LANGUAGE_NAMES[input.language]],
    video: { type: 'url', url },
  };
}

export function encodeHeyGenTranslationRef(translationId: string): string {
  return `${TRANSLATION_REF_PREFIX}${translationId}`;
}

/**
 * The status endpoint when a stored HeyGen id is a translation, else undefined.
 * It answers with the same fields as the video endpoints.
 */
export function heyGenTranslationStatusUrl(
  externalId: string,
): string | undefined {
  if (!externalId.startsWith(TRANSLATION_REF_PREFIX)) return undefined;
  const translationId = externalId.slice(TRANSLATION_REF_PREFIX.length);
  return `${HEYGEN_API_ORIGIN}${HEYGEN_VIDEO_TRANSLATION_PATH}/${encodeURIComponent(translationId)}`;
}

/** The id of the one translation a request asked for. */
export function readHeyGenVideoTranslationId(
  payload: unknown,
): string | undefined {
  const ids = (
    payload as { data?: { video_translation_ids?: unknown } } | null | undefined
  )?.data?.video_translation_ids;
  const id: unknown = Array.isArray(ids) ? ids[0] : undefined;
  return typeof id === 'string' && id.trim() ? id.trim() : undefined;
}
