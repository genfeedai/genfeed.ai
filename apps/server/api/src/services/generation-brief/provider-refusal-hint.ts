/**
 * A provider refusal that has a known fix, matched on the provider's own
 * error text. Seedance rejects a start or reference image that looks like a
 * photographed person ("the input image may contain real person"); seen in
 * runs on 2026-12-06, credits were refunded each time (#12693).
 */
interface ProviderRefusalHint {
  pattern: RegExp;
  hint: string;
}

const PROVIDER_REFUSAL_HINTS: readonly ProviderRefusalHint[] = [
  {
    hint: 'The model refuses images that look like a real person. Use a drawn or stylised face, keep faces out of the start frame and references, or choose a model that accepts real faces, such as Kling 4.0.',
    pattern: /may contain (a )?real person/i,
  },
];

/** The provider's error with the known fix appended, or the error unchanged. */
export function withProviderRefusalHint(errorMessage: string): string {
  const match = PROVIDER_REFUSAL_HINTS.find(({ pattern }) =>
    pattern.test(errorMessage),
  );
  if (!match || errorMessage.includes(match.hint)) return errorMessage;
  return `${errorMessage} ${match.hint}`;
}
