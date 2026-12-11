import { ModelProvider } from '@genfeedai/contracts';
import { MODEL_KEYS } from '@genfeedai/contracts/constants';
import { BadRequestException } from '@nestjs/common';

const REPLICATE_DESTINATION_PATTERN = /^(?:[\w-]+\/[\w.-]+(?::[\w.-]+)?)$/;
const REPLICATE_VERSION_ID_PATTERN = /^[a-f0-9]{25,}$/i;

/**
 * A registry key, label, or endpoint is only safe to case-normalize once it is
 * a non-empty string. Prisma types the columns as `String`, but a registry row
 * or provider capability lookup can still surface `undefined`, `null`, or
 * non-string metadata at runtime, and `toLowerCase` on that threw a
 * `TypeError` in production (#4733). Validate here, before normalizing.
 */
export function isModelMetadataString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

export function baseModelKey(key?: string): string | undefined {
  if (!key || typeof key !== 'string') {
    return key;
  }
  return key.split(':')[0];
}

export function isTrainingKey(key?: unknown): boolean {
  if (!key || typeof key !== 'string') return false;
  const normalized = key.toLowerCase();
  if (normalized.startsWith('genfeed-ai/')) {
    return key.split('/').length === 3;
  }
  if (normalized.startsWith('genfeedai/')) {
    return key.split('/').length === 3;
  }
  return false;
}

export function isTrainerKey(key?: string): boolean {
  const base = baseModelKey(key);
  return base === MODEL_KEYS.REPLICATE_FAST_FLUX_TRAINER;
}

export function isFalDestination(
  key?: string,
  provider?: ModelProvider | string,
): boolean {
  if (!key || typeof key !== 'string') {
    return false;
  }

  if (provider) {
    return provider === ModelProvider.FAL;
  }

  const normalized = key.toLowerCase();
  return normalized.startsWith('fal-ai/') || normalized.startsWith('fal/');
}

/**
 * Build the stable public selection key for a provider endpoint.
 *
 * Replicate and historical `fal-ai/*` keys remain unchanged. Fal partner
 * endpoints receive a `fal/` selection namespace so they can coexist with a
 * Replicate row that uses the same provider-side `owner/model` endpoint.
 */
export function getProviderModelKey(
  provider: ModelProvider | string,
  endpoint: string,
): string {
  if (
    provider === ModelProvider.FAL &&
    !endpoint.toLowerCase().startsWith('fal-ai/')
  ) {
    return `fal/${endpoint}`;
  }

  if (provider === 'beatapi' && !endpoint.startsWith('beatapi/')) {
    return `beatapi/${endpoint}`;
  }

  return endpoint;
}

/**
 * Resolve a collision-safe Fal selection key back to its provider endpoint.
 *
 * The `fal/` namespace match stays case-insensitive for valid keys. Missing or
 * malformed endpoint metadata fails closed with a 400 instead of reaching
 * `toLowerCase` and throwing a `TypeError` (#4733).
 */
export function getFalEndpointFromModelKey(key: string): string {
  if (!isModelMetadataString(key)) {
    throw new BadRequestException({
      detail: 'Model endpoint must be a non-empty string',
      title: 'Model endpoint unavailable',
    });
  }
  return key.toLowerCase().startsWith('fal/') ? key.slice(4) : key;
}

export function isGenfeedAiDestination(key?: string): boolean {
  if (!key || typeof key !== 'string') {
    return false;
  }

  return key.toLowerCase().startsWith('genfeed-ai/');
}

export function isReplicateDestination(
  key?: string,
  provider?: ModelProvider | string,
): boolean {
  if (!key || typeof key !== 'string') {
    return false;
  }
  if (provider) {
    return provider === ModelProvider.REPLICATE;
  }
  if (isFalDestination(key) || isGenfeedAiDestination(key)) {
    return false;
  }
  // Matches owner/model or owner/model:version. The model/version segments
  // allow dots for dot-versioned Replicate keys (e.g. "bytedance/seedream-4.5"),
  // but the owner segment stays dot-free to avoid over-matching arbitrary strings.
  return REPLICATE_DESTINATION_PATTERN.test(key);
}

export function isReplicateVersionId(key?: string): boolean {
  if (!key || typeof key !== 'string') {
    return false;
  }
  // Heuristic: replicate version ids are long hex strings
  return REPLICATE_VERSION_ID_PATTERN.test(key);
}
