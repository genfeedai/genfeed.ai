export function getVoiceTooltip(
  isRecording: boolean,
  isProcessing: boolean,
  startLabel: string,
): string {
  if (isRecording) {
    return 'Stop recording';
  }
  if (isProcessing) {
    return 'Processing…';
  }
  return startLabel;
}
