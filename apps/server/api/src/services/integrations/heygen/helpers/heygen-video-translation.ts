import { HEYGEN_API_ORIGIN } from '@api/services/integrations/heygen/helpers/heygen-video';
import type { ContentLanguage } from '@genfeedai/contracts/api-types/contracts/content-language.contract';
import { traced } from '@libs/tracing/traced';
import { z } from 'zod';

/**
 * HeyGen Video Translation: a source video dubbed and lip-synced into another
 * language. Shapes come from HeyGen's v3 API (`POST /v3/video-translations`,
 * `GET /v3/video-translations/{id}`, `GET /v3/video-translations/languages`,
 * verified 2026-12-17). One request may name several languages and returns one
 * id per language; we send one language per request, so a failure or a charge
 * belongs to one output.
 *
 * The reference does not state how long the finished URL lives, or a limit on
 * the length, size or resolution of the source.
 */
export const HEYGEN_VIDEO_TRANSLATION_PATH = '/v3/video-translations';

/**
 * A translation is read back from its own endpoint, so its stored external id
 * says which one: `heygen-translation:<id>`. Any other HeyGen id is
 * a video, read from the endpoint that rendered it.
 */
const TRANSLATION_REF_PREFIX = 'heygen-translation:';

/**
 * Stored before the request is sent, as `heygen-translation-request:<id>`, so
 * a job whose answer never arrived can still be found by its `callback_id`.
 */
const TRANSLATION_REQUEST_REF_PREFIX = 'heygen-translation-request:';

const TRANSLATION_LIST_PAGE_SIZE = 100;

const translationListSchema = z.object({
  data: z.array(
    z.object({ callback_id: z.string().nullish(), id: z.string().min(1) }),
  ),
  has_more: z.boolean().nullish(),
  next_token: z.string().nullish(),
});

/**
 * HeyGen takes language names, not codes. Verified against
 * `GET /v3/video-translations/languages` (2026-12-17): HeyGen has no bare
 * `Chinese` entry and expects a dialect such as `Chinese (Mandarin, Simplified)`.
 */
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
  zh: 'Chinese (Mandarin, Simplified)',
};

export interface HeyGenVideoTranslationBody {
  callback_id: string;
  output_languages: [string];
  video: { type: 'url'; url: string };
}

export function buildHeyGenVideoTranslationBody(input: {
  language: ContentLanguage;
  requestId: string;
  videoUrl: string;
}): HeyGenVideoTranslationBody {
  const url = input.videoUrl.trim();
  if (!url.startsWith('https://')) {
    throw new Error('HeyGen Video Translation needs an https video URL.');
  }
  return {
    callback_id: input.requestId,
    output_languages: [HEYGEN_LANGUAGE_NAMES[input.language]],
    video: { type: 'url', url },
  };
}

export function encodeHeyGenTranslationRef(translationId: string): string {
  return `${TRANSLATION_REF_PREFIX}${translationId}`;
}

export function encodeHeyGenTranslationRequestRef(requestId: string): string {
  return `${TRANSLATION_REQUEST_REF_PREFIX}${requestId}`;
}

/**
 * The endpoint that answers for a stored HeyGen id. Translations answer with
 * the same fields as videos. Undefined means HeyGen lists no job for an
 * unconfirmed request, which is no proof that it will not appear.
 */
export const resolveHeyGenStatusUrl = traced(
  'resolveHeyGenStatusUrl',
  async (
    externalId: string,
    videoStatusUrl: (videoId: string) => string,
    read: (url: string) => Promise<unknown>,
  ): Promise<string | undefined> => {
    if (externalId.startsWith(TRANSLATION_REQUEST_REF_PREFIX)) {
      const translationId = await findTranslationIdByRequest(
        externalId.slice(TRANSLATION_REQUEST_REF_PREFIX.length),
        read,
      );
      return translationId ? translationStatusUrl(translationId) : undefined;
    }
    return externalId.startsWith(TRANSLATION_REF_PREFIX)
      ? translationStatusUrl(externalId.slice(TRANSLATION_REF_PREFIX.length))
      : videoStatusUrl(externalId);
  },
);

function translationStatusUrl(translationId: string): string {
  return `${HEYGEN_API_ORIGIN}${HEYGEN_VIDEO_TRANSLATION_PATH}/${encodeURIComponent(translationId)}`;
}

/**
 * Reads the list to its end: HeyGen documents no order for it, so a match may
 * be on any page. A repeated page token ends the search.
 */
async function findTranslationIdByRequest(
  requestId: string,
  read: (url: string) => Promise<unknown>,
): Promise<string | undefined> {
  const seenTokens = new Set<string>();
  let token: string | undefined;
  while (true) {
    const query = new URLSearchParams({
      limit: String(TRANSLATION_LIST_PAGE_SIZE),
      ...(token ? { token } : {}),
    });
    const parsed = translationListSchema.safeParse(
      await read(
        `${HEYGEN_API_ORIGIN}${HEYGEN_VIDEO_TRANSLATION_PATH}?${query}`,
      ),
    );
    if (!parsed.success) return undefined;
    const match = parsed.data.data.find(
      ({ callback_id }) => callback_id === requestId,
    );
    if (match) return match.id;
    const next = parsed.data.next_token;
    if (!parsed.data.has_more || !next || seenTokens.has(next)) {
      return undefined;
    }
    seenTokens.add(next);
    token = next;
  }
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
