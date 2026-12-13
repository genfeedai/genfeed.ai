import type { ReactNode } from 'react';

export interface GenerationPlaceholderProps {
  /** Accessible name of the running generation, e.g. "Creating image". */
  label: string;
  /** When the generation started; the estimate counts from here. */
  startedAt?: string | number;
  /** The model's expected duration, from `buildGenerationEtaSnapshot`. */
  estimatedDurationMs?: number;
  /** Progress the provider reported, 0-100. Wins when ahead of the estimate. */
  progress?: number;
  /**
   * CSS aspect ratio of the media being made, e.g. `16 / 9`. Omit when the
   * parent already sizes the box; the placeholder then fills it.
   */
  aspectRatio?: string;
  /** Content laid over the placeholder, such as a status line or cancel. */
  children?: ReactNode;
  className?: string;
}
