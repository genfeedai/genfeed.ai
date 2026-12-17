const AUDIO_MIME_TYPES: Record<string, string> = {
  flac: 'audio/flac',
  m4a: 'audio/mp4',
  mp3: 'audio/mpeg',
  mp4: 'audio/mp4',
  ogg: 'audio/ogg',
  wav: 'audio/wav',
  webm: 'audio/webm',
};

/** Audio bytes as a data URI, typed from the file extension. */
export function toAudioDataUri(audio: {
  data: Buffer;
  filename: string;
}): string {
  const extension = audio.filename.toLowerCase().split('.').pop() ?? '';
  const mimeType = AUDIO_MIME_TYPES[extension] ?? 'audio/mpeg';
  return `data:${mimeType};base64,${audio.data.toString('base64')}`;
}
