import { type RefObject, useEffect, useRef } from 'react';

/**
 * Hands over text typed before the page's scripts ran. React leaves that text
 * in the field when it takes over the server HTML, but fires no change event,
 * so state stays empty beside a filled field. Pass the returned ref to the
 * field, and an `onEarlyInput` that does what its `onChange` does.
 */
export function useEarlyInput<
  T extends HTMLInputElement | HTMLTextAreaElement = HTMLInputElement,
>(onEarlyInput: (value: string) => void): RefObject<T | null> {
  const fieldRef = useRef<T>(null);
  const onEarlyInputRef = useRef(onEarlyInput);

  // use-effect-audit: ignore reads the DOM once, for text typed before hydration
  useEffect(() => {
    const value = fieldRef.current?.value;
    if (value) onEarlyInputRef.current(value);
  }, []);

  return fieldRef;
}
