import localFont from 'next/font/local';

/**
 * Satoshi - Primary sans-serif font for UI and body text
 * Download from: https://fontshare.com/fonts/satoshi
 *
 * Font files required in ./files/:
 * - Satoshi-Variable.woff2
 */
export const satoshi = localFont({
  display: 'swap',
  preload: true,
  src: [
    {
      path: './files/Satoshi-Variable.woff2',
      style: 'normal',
      weight: '300 900',
    },
  ],
  // Distinct name so next/font's <html> class never collides with the
  // `:root { --font-sans }` token. `:root` bridges --font-sans -> --font-satoshi
  // with the system stack as fallback, removing the injection-order footgun.
  variable: '--font-satoshi',
});

/**
 * Zodiak - Editorial serif font for headlines and accents
 * Download from: https://fontshare.com/fonts/zodiak
 *
 * Font files required in ./files/:
 * - Zodiak-Variable.woff2
 * - Zodiak-VariableItalic.woff2
 */
export const zodiak = localFont({
  display: 'swap',
  preload: false, // Only preload primary font
  src: [
    {
      path: './files/Zodiak-Variable.woff2',
      style: 'normal',
      weight: '100 900',
    },
    {
      path: './files/Zodiak-VariableItalic.woff2',
      style: 'italic',
      weight: '100 900',
    },
  ],
  // Distinct name — `:root` bridges --font-serif -> --font-zodiak (see satoshi).
  variable: '--font-zodiak',
});

/**
 * Get combined font class names for use in html element
 * @example
 * <html className={fontVariables}>
 */
export const fontVariables = `${satoshi.variable} ${zodiak.variable}`;

/**
 * Font class names for direct usage
 */
export const fontClassNames = {
  sans: satoshi.className,
  serif: zodiak.className,
};
