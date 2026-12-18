/** One word an avatar video says, timed from the start of the video. */
export interface SpeechWord {
  endSeconds: number;
  startSeconds: number;
  text: string;
}

/** What a finished avatar video says and when: `POST /videos/:id/speech`. */
export interface AvatarSpeech {
  words: SpeechWord[];
}
