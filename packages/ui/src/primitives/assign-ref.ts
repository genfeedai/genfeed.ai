import type { Ref, RefObject } from 'react';

/** Hands an element to a callback ref or an object ref. */
export function assignRef<T>(
  ref: Ref<T> | RefObject<T | null> | undefined,
  value: T | null,
): void {
  if (typeof ref === 'function') {
    ref(value);
    return;
  }

  if (ref && 'current' in ref) {
    ref.current = value;
  }
}
