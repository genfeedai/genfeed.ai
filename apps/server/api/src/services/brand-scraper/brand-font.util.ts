// A default stack (`-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, ...`)
// names fonts the site never chose: its system and fallback families are not
// brand fonts, but a named family elsewhere in the stack still is.
const SYSTEM_FONT_STACK_PATTERN =
  /^(?:var\([^,)]+,\s*)?["']?(?:-apple-system|blinkmacsystemfont|system-ui|ui-sans-serif)/i;
// What a Tailwind or browser default stack lists after the system fonts.
const DEFAULT_STACK_FALLBACK_PATTERN =
  /^(?:roboto|helvetica neue|helvetica|arial|noto sans|liberation sans|ubuntu|cantarell|fira sans|droid sans|oxygen)$/i;

/** Whether a `font-family` value starts with a system font stack. */
export function isDefaultFontStack(value: string): boolean {
  return SYSTEM_FONT_STACK_PATTERN.test(value.trim());
}

/** Whether a family is one a default stack lists after the system fonts. */
export function isDefaultStackFallback(family: string): boolean {
  return DEFAULT_STACK_FALLBACK_PATTERN.test(family);
}
