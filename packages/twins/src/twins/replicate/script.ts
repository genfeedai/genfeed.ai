/** Trigger words in the prediction input, like the LLM twin's. */
export const FAIL_WORD = 'twin-fail';
export const SLOW_WORD = 'twin-slow';

/** A normal prediction finishes this long after it is created. */
export const COMPLETE_MS = 300;
/** A slow one stays processing this long, so a spec can cancel it. */
export const SLOW_MS = 60_000;

export const FAIL_MESSAGE = 'The twin failed this prediction.';

export const DEFAULT_OUTPUT_BASE = 'https://media.example.com';

interface OutputRule {
  matches: RegExp;
  file: string;
}

/**
 * Fixture a model's output points at, by what the model makes. Committed
 * fixtures only: a model kind without a fixture here answers with the image.
 */
const OUTPUT_RULES: readonly OutputRule[] = [];

export function outputFor(model: string | null, base: string): string[] {
  const name = model ?? '';
  const rule = OUTPUT_RULES.find((entry) => entry.matches.test(name));
  return [`${base}/${rule?.file ?? 'image.png'}`];
}

export function triggerOf(
  input: Record<string, unknown>,
): 'fail' | 'slow' | null {
  const text = JSON.stringify(input);
  if (text.includes(FAIL_WORD)) {
    return 'fail';
  }
  return text.includes(SLOW_WORD) ? 'slow' : null;
}
