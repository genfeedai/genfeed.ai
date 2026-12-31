import { createHash } from 'node:crypto';

export const DEFAULT_CLIP_SOURCE_MAX_RETRIES = 3;

export function hashSource(value: string): string {
  return `sha256:${createHash('sha256').update(value).digest('hex')}`;
}
