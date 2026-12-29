import { describe, expect, it } from 'vitest';
import { isAbortError } from './is-abort-error';

describe('isAbortError', () => {
  it('detects AbortError', () => {
    const error = new DOMException('Operation aborted', 'AbortError');
    expect(isAbortError(error)).toBe(true);
  });

  it('detects Error instances with AbortError message', () => {
    const error = new Error('AbortError');
    expect(isAbortError(error)).toBe(true);
  });

  it('returns false for other errors', () => {
    const error = new Error('Regular error');
    expect(isAbortError(error)).toBe(false);
  });

  it('returns false for non-error values', () => {
    expect(isAbortError('string')).toBe(false);
    expect(isAbortError(null)).toBe(false);
    expect(isAbortError(undefined)).toBe(false);
  });
});
