const SOURCE_FAILURE_KEYS = {
  clip_source_youtube_download_failed: 'youtubeDownloadFailed',
  clip_source_youtube_private: 'youtubePrivate',
  clip_source_youtube_refused: 'youtubeRefused',
  clip_source_youtube_unavailable: 'youtubeUnavailable',
} as const;

type SourceFailureCode = keyof typeof SOURCE_FAILURE_KEYS;

function isSourceFailureCode(code: string): code is SourceFailureCode {
  return Object.hasOwn(SOURCE_FAILURE_KEYS, code);
}

/** The translated sentence for a known source failure, by its stored code. */
export function clipperSourceFailureKey(code: string | undefined) {
  return code !== undefined && isSourceFailureCode(code)
    ? SOURCE_FAILURE_KEYS[code]
    : undefined;
}
