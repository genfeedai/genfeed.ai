import {
  deriveEventOrderToken,
  hashEventOrderToken,
  isEventOrderTokenShape,
} from '@api/events/event-order-token.util';
import { describe, expect, it } from 'vitest';

describe('event order token', () => {
  it('derives the same token for the same order and secret', () => {
    expect(deriveEventOrderToken('order-1', 'secret-a')).toBe(
      deriveEventOrderToken('order-1', 'secret-a'),
    );
  });

  it('derives a different token per order and per secret', () => {
    const token = deriveEventOrderToken('order-1', 'secret-a');
    expect(deriveEventOrderToken('order-2', 'secret-a')).not.toBe(token);
    expect(deriveEventOrderToken('order-1', 'secret-b')).not.toBe(token);
  });

  it('makes a url-safe token of the shape the page accepts', () => {
    const token = deriveEventOrderToken('order-1', 'secret-a');
    expect(isEventOrderTokenShape(token)).toBe(true);
    expect(isEventOrderTokenShape(`${token}x`)).toBe(false);
    expect(isEventOrderTokenShape('../etc/passwd')).toBe(false);
  });

  it('stores a hash that is not the token', () => {
    const token = deriveEventOrderToken('order-1', 'secret-a');
    const hash = hashEventOrderToken(token);
    expect(hash).not.toContain(token);
    expect(hash).toBe(hashEventOrderToken(token));
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
  });
});
