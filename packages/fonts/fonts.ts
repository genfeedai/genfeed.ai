import localFont from 'next/font/local';

/**
 * DM Sans - Primary sans-serif font for UI and body text
 * Source: https://fonts.google.com/specimen/DM+Sans (SIL OFL 1.1)
 *
 * Font files required in ./files/:
 * - DMSans-Variable.woff2
 */
export const dmSans = localFont({
  display: 'swap',
  preload: true,
  src: [
    {
      path: './files/DMSans-Variable.woff2',
      style: 'normal',
      weight: '300 900',
    },
  ],
  // Distinct name so next/font's <html> class never collides with the
  // `:root { --font-sans }` token. `:root` bridges --font-sans -> --font-dm-sans
  // with the system stack as fallback, removing the injection-order footgun.
  variable: '--font-dm-sans',
});

/**
 * Fraunces - Editorial serif font for headlines and accents
 * Source: https://fonts.google.com/specimen/Fraunces (SIL OFL 1.1)
 *
 * Font files required in ./files/:
 * - Fraunces-Variable.woff2
 * - Fraunces-VariableItalic.woff2
 */
export const fraunces = localFont({
  display: 'swap',
  preload: false, // Only preload primary font
  src: [
    {
      path: './files/Fraunces-Variable.woff2',
      style: 'normal',
      weight: '100 900',
    },
    {
      path: './files/Fraunces-VariableItalic.woff2',
      style: 'italic',
      weight: '100 900',
    },
  ],
  // Distinct name — `:root` bridges --font-serif -> --font-fraunces (see dmSans).
  variable: '--font-fraunces',
});

/**
 * Get combined font class names for use in html element
 * @example
 * <html className={fontVariables}>
 */
export const fontVariables = `${dmSans.variable} ${fraunces.variable}`;

/**
 * Font class names for direct usage
 */
export const fontClassNames = {
  sans: dmSans.className,
  serif: fraunces.className,
};
