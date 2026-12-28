import { SPEECH_TO_TEXT_PRICE_LABEL } from '@genfeedai/contracts/constants';

export function getVoiceTooltip(
  isRecording: boolean,
  isProcessing: boolean,
): string {
  if (isRecording) {
    return 'Stop recording';
  }
  if (isProcessing) {
    return 'Processing…';
  }
  return `Voice input: ${SPEECH_TO_TEXT_PRICE_LABEL}`;
}
