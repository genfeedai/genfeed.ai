import { type RefCallback, useState } from 'react';

/**
 * Hands over text typed before the page's scripts ran. React leaves that text
 * in the field when it takes over the server HTML, but fires no change event,
 * so state stays empty beside a filled field. Pass the returned ref to the
 * field, and an `onEarlyInput` that does what its `onChange` does.
 */
export function useEarlyInput<
  T extends HTMLInputElement | HTMLTextAreaElement = HTMLInputElement,
>(onEarlyInput: (value: string) => void): RefCallback<T> {
  // Read once: the shared fields attach their ref again on every render.
  const [readEarlyInput] = useState<RefCallback<T>>(() => {
    let hasRead = false;
    return (field: T | null) => {
      if (!field || hasRead) return;
      hasRead = true;
      if (field.value) onEarlyInput(field.value);
    };
  });

  return readEarlyInput;
}
