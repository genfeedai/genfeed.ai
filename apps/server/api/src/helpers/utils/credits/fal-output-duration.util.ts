/**
 * Fal video models return one frame more than `seconds * fps` (up to 62.5 ms at
 * 16 fps), and the audio track can end slightly after the last frame. The
 * largest overrun measured on a real render is 80 ms.
 */
const FAL_DURATION_ROUNDING_SECONDS = 0.1;

export function isWithinFundedFalDuration(
  measuredSeconds: number,
  fundedSeconds: number,
): boolean {
  return measuredSeconds <= fundedSeconds + FAL_DURATION_ROUNDING_SECONDS;
}
