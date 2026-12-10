import { describe, expect, it } from 'vitest';
import { classifyEventFailure } from './event-failure-kind.util';

describe('classifyEventFailure', () => {
  it('calls a refusal of the input picture a photo problem', () => {
    expect(classifyEventFailure('Flagged by the safety checker')).toBe('photo');
    expect(classifyEventFailure('No face detected in the image')).toBe('photo');
  });

  it('leaves timeouts and anything unknown retryable', () => {
    expect(classifyEventFailure('Generation timed out')).toBe('unknown');
    expect(classifyEventFailure('Replicate 500')).toBe('unknown');
  });
});
