import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { generateWebTokenCss } from './web-css';

describe('generateWebTokenCss', () => {
  it('ships the same theme variables the generator produces', () => {
    const shipped = readFileSync(
      join(__dirname, '../../web-tokens.css'),
      'utf8',
    );
    expect(generateWebTokenCss()).toBe(shipped.trimEnd());
  });

  it.each([':root:not([data-theme])', "[data-theme='dark']"])(
    'keeps cards and the menu one step above black in %s',
    (selector) => {
      const block = generateWebTokenCss()
        .split(`${selector} {`)[1]
        ?.split('}')[0];
      expect(block).toContain('--background: 0 0% 0%;');
      expect(block).toContain('--menu: 0 0% 2.5%;');
      expect(block).toContain('--card: 0 0% 2.5%;');
    },
  );

  it('provides a System dark fallback until a resolved attribute is applied', () => {
    const css = generateWebTokenCss();

    expect(css).toContain('@media (prefers-color-scheme: dark)');
    expect(css).toContain(':root:not([data-theme])');
    expect(css).toContain('--background: 0 0% 0%');
  });
});
