import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

describe('Fonts and global stylesheet performance contracts', () => {
  it('keeps calendar.css out of globals.css and scopes scrollbar rules away from universal *:hover', () => {
    const source = readFileSync(
      join(process.cwd(), '../../packages/styles/globals.css'),
      'utf8',
    );

    expect(source).not.toContain('@import "./calendar.css";');
    expect(source).not.toMatch(/^\*:hover\s*\{/m);
  });

  it('loads variable woff2 files for satoshi and zodiak fonts', () => {
    const fontsSource = readFileSync(
      join(process.cwd(), '../../packages/fonts/fonts.ts'),
      'utf8',
    );

    expect(fontsSource).toContain('./files/Satoshi-Variable.woff2');
    expect(fontsSource).toContain('./files/Zodiak-Variable.woff2');
    expect(fontsSource).toContain('./files/Zodiak-VariableItalic.woff2');
    expect(fontsSource).not.toContain('./files/Satoshi-Regular.woff2');
    expect(fontsSource).not.toContain('./files/Zodiak-Regular.woff2');
  });
});
