import { ValidationException } from '@api/exceptions/validation.exception';
import { uniqueViolationIndex } from '@api/shared/utils/unique-violation.util';

const HANDLE_INDEXES: ReadonlySet<string | undefined> = new Set([
  'library_elements_org_brand_handle_live_key',
  'personas_org_brand_handle_live_key',
]);

/**
 * Maps a lost race for a handle to the refusal the check before the write
 * gives. It never names the brand or the holder: the caller may not see them.
 */
export function rethrowHandleConflict(
  error: unknown,
  handle?: string | null,
): never {
  if (HANDLE_INDEXES.has(uniqueViolationIndex(error))) {
    throw new ValidationException(
      `The handle @${handle} is already taken`,
      'handle',
      handle,
    );
  }
  throw error;
}
