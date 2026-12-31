const RELEASE_VERSION_PATTERN = /^ffmpeg version n?(\d+)\./m;

/** First release that reads any option's value from a file: `-/option path`. */
const OPTION_FILE_MAJOR_VERSION = 7;

/**
 * The option that reads a `-filter_complex` graph from a file, for the ffmpeg
 * that printed `versionOutput`. Releases before 7 only know
 * `-filter_complex_script`; release 9 removed it. A build without a release
 * number is a development build, newer than both.
 */
export function filterGraphFileOption(versionOutput: string): string {
  const major = RELEASE_VERSION_PATTERN.exec(versionOutput)?.[1];
  return major !== undefined && Number(major) < OPTION_FILE_MAJOR_VERSION
    ? '-filter_complex_script'
    : '-/filter_complex';
}
