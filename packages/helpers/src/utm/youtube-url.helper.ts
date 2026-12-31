/**
 * YouTube ignores `utm_*`, and any extra query on a YouTube URL can break the
 * X player card. A raw YouTube link is therefore always sent clean; clicks on
 * one are counted by wrapping it in a first-party short link instead.
 */

const CANONICAL_VIDEO_URL = 'https://www.youtube.com/watch?v=';
const VIDEO_ID_PATTERN = /^[\w-]{11}$/;
const VIDEO_PATH_PATTERN = /^\/(?:shorts|live|v)\/([^/]+)\/?$/;
/** Query parameters that change what the viewer sees; all others are dropped. */
const VIDEO_PLAYBACK_PARAMETERS = ['t', 'list'] as const;
const TRACKING_PARAMETERS: ReadonlySet<string> = new Set([
  'ab_channel',
  'fbclid',
  'feature',
  'gclid',
  'pp',
  'si',
]);

/**
 * A YouTube link in running text, with or without its scheme. The lookbehind
 * keeps a YouTube URL carried inside another URL out of the match.
 */
const YOUTUBE_URL_IN_TEXT_PATTERN =
  /(?<![\w./@=%-])(?:https?:\/\/)?(?:[a-z0-9-]+\.)*(?:youtube\.com|youtu\.be)\/[^\s<>"'`()[\]{}*|\\]+/gi;
const TRAILING_PUNCTUATION_PATTERN = /[.,;:!?]+$/;
const TRAILING_DOTS_PATTERN = /\.+$/;
const HTTP_SCHEME_PATTERN = /^https?:\/\//i;
const WATCH_PATH_PATTERN = /^\/watch\/?$/;

function parseYouTubeUrl(url: string): URL | null {
  const candidate = url.trim().replaceAll('&amp;', '&');
  const absolute = HTTP_SCHEME_PATTERN.test(candidate)
    ? candidate
    : `https://${candidate}`;
  try {
    const parsed = new URL(absolute);
    return isYouTubeHostname(parsed.hostname) ? parsed : null;
  } catch {
    return null;
  }
}

function isYouTubeHostname(hostname: string): boolean {
  const host = hostname.toLowerCase();
  return ['youtube.com', 'youtu.be'].some(
    (domain) => host === domain || host.endsWith(`.${domain}`),
  );
}

function readVideoId(url: URL): string | null {
  const candidate = url.hostname.toLowerCase().endsWith('youtu.be')
    ? url.pathname.split('/')[1]
    : WATCH_PATH_PATTERN.test(url.pathname)
      ? url.searchParams.get('v')
      : VIDEO_PATH_PATTERN.exec(url.pathname)?.[1];
  return candidate && VIDEO_ID_PATTERN.test(candidate) ? candidate : null;
}

function isTrackingParameter(name: string): boolean {
  const normalized = name.toLowerCase();
  return normalized.startsWith('utm_') || TRACKING_PARAMETERS.has(normalized);
}

export function isYouTubeUrl(url: string): boolean {
  return parseYouTubeUrl(url) !== null;
}

/** The video a YouTube URL plays, or null for a channel, playlist or other URL. */
export function getYouTubeVideoId(url: string): string | null {
  const parsed = parseYouTubeUrl(url);
  return parsed ? readVideoId(parsed) : null;
}

/**
 * The clean form of a YouTube URL: `https://www.youtube.com/watch?v=<id>` for a
 * video (keeping its start time and playlist), and the URL without tracking
 * parameters for anything else on YouTube. Every other URL is returned as is.
 */
export function cleanYouTubeUrl(url: string): string {
  const parsed = parseYouTubeUrl(url);
  if (!parsed) return url;

  const videoId = readVideoId(parsed);
  if (videoId) {
    const canonical = new URL(`${CANONICAL_VIDEO_URL}${videoId}`);
    for (const name of VIDEO_PLAYBACK_PARAMETERS) {
      const value = parsed.searchParams.get(name);
      if (value) canonical.searchParams.set(name, value);
    }
    return canonical.toString();
  }

  const tracking = [...new Set(parsed.searchParams.keys())].filter(
    isTrackingParameter,
  );
  if (tracking.length === 0) return url;
  for (const name of tracking) parsed.searchParams.delete(name);
  return parsed.toString();
}

/** Clean every YouTube link in a caption, article body or generated text. */
export function cleanYouTubeLinksInText(text: string): string {
  return text.replace(YOUTUBE_URL_IN_TEXT_PATTERN, (matched) => {
    const url = matched.replace(TRAILING_PUNCTUATION_PATTERN, '');
    const cleaned = cleanYouTubeUrl(url);
    return (
      (url.includes('&amp;') ? cleaned.replaceAll('&', '&amp;') : cleaned) +
      matched.slice(url.length)
    );
  });
}

/**
 * Hosts that serve YouTube video, the media CDN included. Genfeed downloads
 * nothing from them: the YouTube Terms of Service and API policies forbid it.
 */
const YOUTUBE_MEDIA_DOMAINS = [
  'youtube.com',
  'youtu.be',
  'youtube-nocookie.com',
  'googlevideo.com',
] as const;

export function isYouTubeSourceUrl(url: string | null | undefined): boolean {
  if (!url) return false;
  const candidate = url.trim();
  try {
    const { hostname } = new URL(
      HTTP_SCHEME_PATTERN.test(candidate) ? candidate : `https://${candidate}`,
    );
    const host = hostname.toLowerCase().replace(TRAILING_DOTS_PATTERN, '');
    return YOUTUBE_MEDIA_DOMAINS.some(
      (domain) => host === domain || host.endsWith(`.${domain}`),
    );
  } catch {
    return false;
  }
}
