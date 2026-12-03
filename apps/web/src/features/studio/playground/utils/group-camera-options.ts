import {
  GENERATION_SETUP_CAMERA_ANGLE_KEYS,
  GENERATION_SETUP_CAMERA_SHOT_SIZE_KEYS,
} from '@/features/studio/constants/generation-setup-camera-groups.constant';
import type { GenerationSetupLookOption } from '@/features/studio/props/generation-setup.props';

interface CameraGroupLabels {
  angle: string;
  lens: string;
  shotSize: string;
}

const OTHER_RANK = 2000;
const SHOT_SIZE_RANK = 1000;

function rankOf(key: string): number {
  const angle = (
    GENERATION_SETUP_CAMERA_ANGLE_KEYS as readonly string[]
  ).indexOf(key);
  if (angle >= 0) return angle;
  const size = (
    GENERATION_SETUP_CAMERA_SHOT_SIZE_KEYS as readonly string[]
  ).indexOf(key);
  return size >= 0 ? SHOT_SIZE_RANK + size : OTHER_RANK;
}

/**
 * Sections the Camera options into Angle, Shot size and the rest, each in the
 * order of its key list. Options outside both lists keep their catalog order
 * in the last section.
 */
export function groupCameraOptions(
  options: readonly GenerationSetupLookOption[],
  labels: CameraGroupLabels,
): GenerationSetupLookOption[] {
  return options
    .map((option, index) => ({
      index,
      option,
      rank: rankOf(String(option.key)),
    }))
    .sort((a, b) => a.rank - b.rank || a.index - b.index)
    .map(({ option, rank }) => ({
      ...option,
      group:
        rank < SHOT_SIZE_RANK
          ? labels.angle
          : rank < OTHER_RANK
            ? labels.shotSize
            : labels.lens,
    }));
}
