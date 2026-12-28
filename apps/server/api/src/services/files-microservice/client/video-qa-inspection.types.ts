/** Body of POST /v1/files/processing/video-qa. Takes a clip, a still or a voice. */
export interface VideoQaInspectionParams {
  videoUrl: string;
  isContactSheetEnabled: boolean;
  blackDurationSeconds: number;
  freezeDurationSeconds: number;
  /** Compares the clip's last frame with this image. */
  endFrameUrl?: string;
  /** Adds cropdetect lines to `detectLog`. */
  isBorderCheckEnabled?: boolean;
  /** The file is one still picture: measures its brightness and colour range. */
  isStill?: boolean;
}

/** Raw logs from the files service, read by `buildVideoQaReport`. */
export interface VideoQaInspection {
  probeJson: string;
  detectLog: string;
  loudnessLog: string | null;
  decodeOk: boolean;
  contactSheetUrl: string | null;
  /** 0 to 1; null when no end frame was given or it could not be measured. */
  endFrameSsim?: number | null;
}
