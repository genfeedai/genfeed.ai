import { ValidationException } from '@api/exceptions/validation.exception';
import { InputValidationUtil } from '@api/helpers/utils/input-validation/input-validation.util';

/**
 * Member IDs are user IDs: opaque strings, including legacy Better Auth base62
 * IDs, so they are not held to the entity-id format.
 */
export function validatePersonaMemberIds(memberIds: string[]): string[] {
  if (memberIds.length === 0) {
    throw new ValidationException('memberIds array cannot be empty');
  }
  return memberIds.map((memberId, index) =>
    InputValidationUtil.validateString(memberId, `memberIds[${index}]`, {
      sanitize: false,
    }),
  );
}
