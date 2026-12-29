/** One credit pays for this many seconds of audio, counted per started block. */
const SPEECH_TO_TEXT_SECONDS_PER_CREDIT = 30;
/** Longer audio is refused before anything is charged. */
export const SPEECH_TO_TEXT_MAX_SECONDS = 30 * 60;
/** The largest file the transcription provider accepts. */
export const SPEECH_TO_TEXT_MAX_BYTES = 25 * 1024 * 1024;

const SPEECH_TO_TEXT_MAX_MINUTES = SPEECH_TO_TEXT_MAX_SECONDS / 60;

/** What a translated price line needs. */
export const SPEECH_TO_TEXT_PRICE_VALUES = {
  minutes: SPEECH_TO_TEXT_MAX_MINUTES,
  seconds: SPEECH_TO_TEXT_SECONDS_PER_CREDIT,
};

/** The price in words, for descriptions agents read. */
export const SPEECH_TO_TEXT_PRICE_LABEL = `1 credit per ${SPEECH_TO_TEXT_SECONDS_PER_CREDIT} seconds, up to ${SPEECH_TO_TEXT_MAX_MINUTES} minutes`;

export const SPEECH_TO_TEXT_TOO_LONG_MESSAGE = `This audio is longer than ${SPEECH_TO_TEXT_MAX_MINUTES} minutes. Use a shorter file. Nothing was charged.`;
export const SPEECH_TO_TEXT_UNREADABLE_MESSAGE =
  'We could not read the length of this audio. Try another file. Nothing was charged.';

/**
 * Encoders pad a file by up to a tenth of a second, so only whole tenths count:
 * a 30-second clip that decodes to 30.07 s is one credit.
 */
function toBillableSeconds(seconds: number): number {
  return Math.floor(seconds * 10) / 10;
}

export function isSpeechToTextTooLong(seconds: number): boolean {
  return toBillableSeconds(seconds) > SPEECH_TO_TEXT_MAX_SECONDS;
}

/** Credits for one transcription, from the measured length of its audio. */
export function speechToTextCredits(seconds: number): number {
  return Math.max(
    1,
    Math.ceil(toBillableSeconds(seconds) / SPEECH_TO_TEXT_SECONDS_PER_CREDIT),
  );
}
