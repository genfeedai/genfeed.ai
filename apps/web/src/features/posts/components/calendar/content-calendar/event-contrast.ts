const HEX_COLOR = /^#?([0-9a-f]{6})$/i;
const LIGHT_BACKGROUND_THRESHOLD = 0.4;

function linearChannel(channel: number): number {
  const value = channel / 255;
  return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
}

/**
 * Text color that reads on a solid event color: near-black on a light color
 * (yellow, white), white on everything else. A color that is not a six digit
 * hex gets white, the common case for the platform colors.
 */
export function readableTextColor(color: string): string {
  const match = HEX_COLOR.exec(color.trim());
  if (!match?.[1]) {
    return '#ffffff';
  }

  const value = Number.parseInt(match[1], 16);
  const luminance =
    0.2126 * linearChannel((value >> 16) & 255) +
    0.7152 * linearChannel((value >> 8) & 255) +
    0.0722 * linearChannel(value & 255);

  return luminance > LIGHT_BACKGROUND_THRESHOLD ? '#0a0a0a' : '#ffffff';
}

/** Makes a slot solid in `color`; the chip styles in calendar.css read these. */
export function applyChipColors(el: HTMLElement, color: string): void {
  el.classList.add('gen-calendar-event-host--chip');
  el.style.setProperty('--gen-event-color', color);
  el.style.setProperty('--gen-event-foreground', readableTextColor(color));
}
