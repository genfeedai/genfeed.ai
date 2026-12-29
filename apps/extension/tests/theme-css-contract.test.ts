import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/** Every compiled rule that applies to the page itself. */
const PAGE_RULE_PATTERN =
  /(?<=^|[{},])(?:html|body|:root)(?:,[^{}]*)?\{([^{}]*)\}/g;
const PAGE_SIZE_LOCK_PATTERN =
  /(?:^|;)(?:(?:max-)?(?:height|width|block-size|inline-size)|overflow(?:-[xy])?|contain|position):/;

const appRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
);

function readSource(relativePath: string): string {
  return readFileSync(path.join(appRoot, relativePath), 'utf8');
}

describe('browser extension theme CSS contract', () => {
  it('emits semantic utilities through the production Tailwind pipeline', () => {
    const temporaryDirectory = mkdtempSync(
      path.join(tmpdir(), 'genfeed-extension-tailwind-'),
    );
    const outputPath = path.join(temporaryDirectory, 'theme.css');
    const buildScript = path.resolve(
      appRoot,
      '../..',
      'scripts/ui/build-extension-theme-css.ts',
    );

    try {
      execFileSync('bun', [buildScript, '--output', outputPath], {
        cwd: appRoot,
      });

      const compiledStyles = readFileSync(outputPath, 'utf8');
      for (const selector of [
        '.bg-background',
        '.text-foreground',
        '.border-border',
        '.bg-elevated',
        '.z-50',
        '.bg-accent',
        '.aspect-square',
        String.raw`.focus\:bg-hover`,
        String.raw`.hover\:bg-hover`,
      ]) {
        expect(compiledStyles).toContain(selector);
      }
      expect(compiledStyles).not.toContain('@theme');

      // Chrome sizes the popup window from the page content. A page-level
      // height or overflow lock leaves that window at 25 by 25 pixels.
      const pageRules = [...compiledStyles.matchAll(PAGE_RULE_PATTERN)].map(
        ([, declarations]) => declarations,
      );
      expect(pageRules.length).toBeGreaterThan(0);
      for (const declarations of pageRules) {
        expect(declarations).not.toMatch(PAGE_SIZE_LOCK_PATTERN);
      }
      expect(compiledStyles).not.toContain('@source');
      // The `@shipshitdev/ui` vendor `@source` scan (the only place that ever
      // referenced a literal `dark:` utility) was removed in #3490. Every
      // in-repo primitive now themes purely through the semantic CSS custom
      // properties (`bg-background` resolves `hsl(var(--background))`, which
      // already responds to `[data-theme="dark"]`), so no `dark:`-prefixed
      // candidate is scanned into this bundle. What still matters in
      // production is that IF a `dark:` utility is ever introduced, the
      // custom variant binds it to `[data-theme="dark"]` and never falls
      // back to the default `prefers-color-scheme` media query.
      expect(compiledStyles).not.toMatch(
        /@media \(prefers-color-scheme:dark\)\{\.dark\\:/,
      );
    } finally {
      rmSync(temporaryDirectory, { force: true, recursive: true });
    }
  });

  it('registers shared semantic variables as Tailwind v4 color utilities', () => {
    const styles = readSource('src/tailwind.css');
    const runtimeStyles = readSource('src/style.css');

    expect(styles).toContain('@theme inline');
    expect(styles).toContain('@custom-variant dark');
    expect(runtimeStyles).toContain('@import "./style.generated.css"');
    expect(styles).toMatch(/@import ['"]tailwindcss['"] source\(none\)/);
    expect(styles).toContain('@source "./"');
    expect(styles).toContain('@source "../../../packages/ui/src/primitives"');
    expect(styles).not.toContain('@shipshitdev/ui');
    expect(styles).toContain('--color-background: hsl(var(--background))');
    expect(styles).toContain('--color-foreground: hsl(var(--foreground))');
    expect(styles).toContain('--color-muted: hsl(var(--muted))');
    expect(styles).toContain('--color-border: hsl(var(--border))');
    expect(styles).toContain(
      '--color-primary-foreground: hsl(var(--primary-foreground))',
    );
  });

  it.each(['src/popup.html', 'src/sidepanel.html'])(
    'shows a readable message from %s while the app root is empty',
    (documentPath) => {
      const page = new DOMParser().parseFromString(
        // Plasmo adds the root and the entry script in front of </body>.
        readSource(documentPath).replace(
          '</body>',
          '<div id="__plasmo"></div></body>',
        ),
        'text/html',
      );
      const visibleMessage = 'body:has(> #__plasmo:empty) > #startup-failure';

      expect(page.querySelector('style')?.textContent).toContain(
        visibleMessage,
      );
      expect(page.querySelector(visibleMessage)?.textContent).toContain(
        'Genfeed did not open',
      );

      page.getElementById('__plasmo')?.append(page.createElement('main'));
      expect(page.querySelector(visibleMessage)).toBeNull();
    },
  );

  it('keeps System CSS safe when JavaScript is unavailable', () => {
    const themeStyles = readSource('src/styles/theme.css');

    expect(themeStyles).toContain('@media (prefers-color-scheme: dark)');
    expect(themeStyles).toContain(':root:not([data-theme])');
  });

  it('keeps ordinary extension chrome on semantic colors', () => {
    expect(readSource('src/components/settings/AutoFillToggle.tsx')).toContain(
      '@ui/primitives/switch',
    );
    expect(
      readSource('src/components/pages/ImportedSourcesPage.tsx'),
    ).not.toContain('zinc-');
    expect(readSource('src/components/ui/Icons.tsx')).not.toContain('zinc-');
  });
});
