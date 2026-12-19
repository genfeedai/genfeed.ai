export interface VoiceNameSource {
  metadataLabel?: string;
}

/** A voice's own name, or '' when it has none. Callers show a translated label then, never an ID. */
export function getVoiceName(voice: VoiceNameSource): string {
  return voice.metadataLabel?.trim() ?? '';
}
