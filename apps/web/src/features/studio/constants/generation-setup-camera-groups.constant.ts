/**
 * How the Camera list is sectioned in the Look menu. A key keeps the section
 * and the order listed here; any other key (an organization's own camera, or a
 * lens-style platform one) falls to the last section in its catalog order.
 */
export const GENERATION_SETUP_CAMERA_ANGLE_KEYS = [
  'eye-level',
  'shoulder-level',
  'hip-level',
  'ground-level',
  'low-angle',
  'high-angle',
  'birds-eye',
  'worms-eye',
  'dutch-angle',
  'drone',
  'over-the-shoulder',
  'pov',
] as const;

export const GENERATION_SETUP_CAMERA_SHOT_SIZE_KEYS = [
  'establishing',
  'extreme-wide',
  'wide-shot',
  'full-shot',
  'medium-wide',
  'cowboy',
  'medium-shot',
  'medium-close-up',
  'close-up',
  'extreme-close-up',
] as const;
