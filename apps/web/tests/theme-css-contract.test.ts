import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

describe('Tailwind theme selector contract', () => {
  it('scans only browser application and shared UI sources', () => {
    const shared = readFileSync(
      join(process.cwd(), '../../packages/styles/globals.css'),
      'utf8',
    );
    const appEntry = readFileSync(
      join(process.cwd(), 'app/styles.css'),
      'utf8',
    );

    expect(shared).toContain('@import "tailwindcss" source(none);');
    expect(shared).not.toContain('@source "../../apps/web";');
    expect(shared).not.toContain('@source "../../apps/marketing";');
    expect(shared).not.toContain('@source "../../apps/server";');
    expect(appEntry).toContain('@source "../src";');
    expect(appEntry).toContain('@source "../../../packages/ui";');
    expect(appEntry).toContain('@source not "../../../**/.next/**";');
    expect(appEntry).not.toContain('apps/marketing');
    expect(appEntry).not.toContain('apps/server');
  });

  it('keeps the page menu still while preserving deliberate motion and progress indicators', () => {
    const appEntry = readFileSync(
      join(process.cwd(), 'app/styles.css'),
      'utf8',
    );
    const policy = readFileSync(
      join(process.cwd(), '../../packages/styles/motion-policy.css'),
      'utf8',
    );
    const rail = readFileSync(
      join(process.cwd(), 'src/components/shell/app-rail/AppRail.tsx'),
      'utf8',
    );
    const sidebar = readFileSync(
      join(process.cwd(), 'src/components/layouts/app/DesktopSidebar.tsx'),
      'utf8',
    );

    expect(appEntry).toContain(
      '@import "../../../packages/styles/motion-policy.css";',
    );
    expect(policy).not.toContain('[data-motion="layout"]');
    expect(policy).toContain('[data-motion="allow"] *');
    expect(policy).toContain('[class*="genfeed-loader"]');
    // 0.01ms still starts a transition on every element a style change reaches,
    // which made clicks in an open menu about twice as slow.
    expect(policy).toContain('transition-duration: 0s !important;');
    expect(policy).not.toMatch(/transition-duration: 0\.\d+m?s/);
    expect(policy).toContain('animation-duration: 0.01ms !important;');
    expect(rail).not.toContain('data-motion="allow"');
    expect(sidebar).not.toContain('data-motion="allow"');
  });

  it('switches theme colors by data-theme, never by color-scheme', () => {
    // The app sets no color-scheme, so light-dark() never sees the dark theme
    // and the production CSS build can polyfill it to an invalid value.
    for (const file of ['globals.css', 'shadcn-theme.css', 'theme.css']) {
      const source = readFileSync(
        join(process.cwd(), '../../packages/styles', file),
        'utf8',
      );
      expect(source).not.toContain('light-dark(');
    }
  });

  it('binds dark variants to the data-theme attribute used by next-themes', () => {
    const source = readFileSync(
      join(process.cwd(), '../../packages/styles/globals.css'),
      'utf8',
    );

    expect(source).toContain(
      '@custom-variant dark (&:where([data-theme="dark"], [data-theme="dark"] *));',
    );
  });

  it('keeps opt-in opacity and transform transitions available on buttons', () => {
    const source = readFileSync(
      join(process.cwd(), '../../packages/styles/globals.css'),
      'utf8',
    );

    const buttonRule = source.match(/\.btn,\s*button\s*\{(?<body>[^}]*)\}/)
      ?.groups?.body;

    expect(buttonRule).toContain('opacity');
    expect(buttonRule).toContain('transform');
    expect(buttonRule).not.toContain('transition-property: all');
  });
});
