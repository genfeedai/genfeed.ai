import type { GenerationHarnessReceipt } from '@genfeedai/contracts/interfaces';

/**
 * The shape and length a person or agent asked for, kept on the receipt so the
 * finished file can be compared with them. Only what the request named: a
 * default of ours is not something the model has to match.
 */
export function requestedMediaField({
  duration,
  height,
  width,
}: {
  duration?: number;
  height?: number;
  width?: number;
}): Pick<GenerationHarnessReceipt, 'requestedMedia'> {
  const requestedMedia = {
    ...(duration ? { durationSeconds: duration } : {}),
    ...(height && width ? { height, width } : {}),
  };
  return Object.keys(requestedMedia).length > 0 ? { requestedMedia } : {};
}
