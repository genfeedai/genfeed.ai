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

/**
 * Names the size fal reported that the stored file contradicts. Fal may report
 * the requested or video-stream duration while the file also counts its audio
 * track, so only the duration gets the rounding allowance.
 */
export function findFalMeasurementConflict(
  reported: Record<string, unknown>,
  measured: Record<string, unknown>,
): 'width' | 'height' | 'duration' | undefined {
  return (['width', 'height', 'duration'] as const).find((key) => {
    const reportedValue = reported[key];
    const measuredValue = measured[key];
    if (reportedValue === undefined || reportedValue === measuredValue)
      return false;
    return !(
      key === 'duration' &&
      typeof reportedValue === 'number' &&
      typeof measuredValue === 'number' &&
      Math.abs(measuredValue - reportedValue) <= FAL_DURATION_ROUNDING_SECONDS
    );
  });
}
