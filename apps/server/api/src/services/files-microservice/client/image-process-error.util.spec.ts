import { isUnreadableImageError } from '@api/services/files-microservice/client/image-process-error.util';
import { describe, expect, it } from 'vitest';

describe('isUnreadableImageError', () => {
  it('is true for a 422 from the files service', () => {
    expect(isUnreadableImageError({ response: { status: 422 } })).toBe(true);
  });

  it.each([
    [{ response: { status: 500 } }],
    [{ response: { status: 400 } }],
    [{ code: 'ECONNREFUSED' }],
    [new Error('boom')],
    [null],
    [undefined],
  ])('is false for %j', (error) => {
    expect(isUnreadableImageError(error)).toBe(false);
  });
});
