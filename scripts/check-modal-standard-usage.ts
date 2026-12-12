import { readFileSync } from 'node:fs';
import path from 'node:path';
import { globSync } from 'glob';

const WHITESPACE_RUN_PATTERN = /\s+/;

const ROOT = process.cwd();

const INCLUDE_GLOBS = [
  'apps/*/app/**/*.{ts,tsx}',
  'apps/*/src/**/*.{ts,tsx}',
  'apps/*/packages/**/*.{ts,tsx}',
  'packages/*/**/*.{ts,tsx}',
];
const EXCLUDE_GLOBS = [
  '**/*.test.*',
  '**/*.spec.*',
  '**/*.mdx',
  '**/*.md',
  '**/node_modules/**',
  '**/*.d.ts',
  '**/dist/**',
  '**/.next/**',
  '**/.turbo/**',
];

const ALLOWED_DIALOG_IMPORT_PATH_SEGMENTS = [
  '/packages/ui/src/primitives/dialog.tsx',
  '/packages/ui/src/primitives/command.tsx',
];

const SHOW_MODAL_PATTERN = /\bshowModal\s*\(/g;
const DIALOG_IMPORT_PATTERN = /from\s+['"]@radix-ui\/react-dialog['"]/g;

export type Violation = {
  file: string;
  line: number;
  reason: string;
};

const QUOTED_STRING_PATTERN = /(['"`])((?:(?!\1)[^\n\\])*)\1/g;
const OVERLAY_ALLOW_PATTERN = /ui-guard-allow:overlay\s+--\s+\S/;

/**
 * The shared UI package owns scrims, drawers and loading veils; everywhere
 * else must compose `Dialog`, `Popover`, `DropdownMenu` or `LoadingOverlay`
 * so Escape, focus trapping and focus restore come with the surface.
 */
function isUiPackageFile(filePath: string): boolean {
  return filePath.replaceAll('\\', '/').includes('/packages/ui/src/');
}

function classifyOverlayClasses(classes: string): string | null {
  const tokens = new Set(classes.split(WHITESPACE_RUN_PATTERN).filter(Boolean));
  if (tokens.has('pointer-events-none')) {
    return null;
  }

  const hasFixedBackdrop =
    tokens.has('fixed') && (tokens.has('inset-0') || tokens.has('inset-y-0'));
  if (hasFixedBackdrop) {
    return 'Hand-built `fixed inset-0` overlay. Use the shared `Dialog` (placement: center, left, right, top) so Escape, focus trap and focus restore come with it.';
  }

  const isScrimVeil =
    tokens.has('absolute') &&
    tokens.has('inset-0') &&
    [...tokens].some((token) => token.startsWith('backdrop-blur')) &&
    [...tokens].some((token) => token.startsWith('bg-'));
  if (isScrimVeil) {
    return 'Hand-built loading veil. Use `LoadingOverlay` from `@ui/primitives/loading-overlay`.';
  }

  return null;
}

export function findOverlayViolations(
  filePath: string,
  content: string,
): Violation[] {
  if (isUiPackageFile(filePath)) {
    return [];
  }

  const lines = content.split('\n');
  const violations: Violation[] = [];

  lines.forEach((text, index) => {
    const isAllowed =
      OVERLAY_ALLOW_PATTERN.test(text) ||
      OVERLAY_ALLOW_PATTERN.test(lines[index - 1] ?? '');
    if (isAllowed) {
      return;
    }

    for (const match of text.matchAll(QUOTED_STRING_PATTERN)) {
      const reason = classifyOverlayClasses(match[2] ?? '');
      if (reason) {
        violations.push({
          file: path.relative(ROOT, filePath),
          line: index + 1,
          reason,
        });
        break;
      }
    }
  });

  return violations;
}

const DIALOG_CONTENT_OPEN_PATTERN = /<DialogContent\b/g;
const DIALOG_BODY_ALLOW_PATTERN = /ui-guard-allow:dialog-body\s+--\s+\S/;

/**
 * Every `<DialogContent>` renders a `<DialogBody>` inside it, so the header
 * and the footer stay put while the body scrolls. `DialogContent` itself does
 * not scroll, so a dialog without a body cannot scroll at all.
 * Escape hatch: `// ui-guard-allow:dialog-body -- reason` above the tag.
 */
export function findDialogBodyViolations(
  filePath: string,
  content: string,
): Violation[] {
  if (filePath.replaceAll('\\', '/').endsWith('/primitives/dialog.tsx')) {
    return [];
  }

  const lines = content.split('\n');
  const violations: Violation[] = [];

  for (const match of content.matchAll(DIALOG_CONTENT_OPEN_PATTERN)) {
    const start = match.index ?? 0;
    const line = content.slice(0, start).split('\n').length;
    const isAllowed =
      DIALOG_BODY_ALLOW_PATTERN.test(lines[line - 1] ?? '') ||
      DIALOG_BODY_ALLOW_PATTERN.test(lines[line - 2] ?? '');
    if (isAllowed) {
      continue;
    }

    const end = content.indexOf('</DialogContent>', start);
    const block = end === -1 ? content.slice(start) : content.slice(start, end);
    if (!block.includes('<DialogBody')) {
      violations.push({
        file: path.relative(ROOT, filePath),
        line,
        reason:
          'A `DialogContent` renders a `DialogBody` around its content, so the header and footer stay put and only the body scrolls. Use `DialogBody` (or `scrollable={false}` when the content owns its scrolling).',
      });
    }
  }

  return violations;
}

const SIDE_PLACEMENT_PATTERN =
  /\bplacement\s*=\s*(?:"(?:left|right)"|'(?:left|right)'|\{[^}]*['"`](?:left|right)['"`][^}]*\})/;
const PHONE_ONLY_PATTERN = /(?:^|[\s'"`])md:hidden(?=[\s'"`])/;

/**
 * The opening `<DialogContent ...>` tag from `start`, up to its closing `>`,
 * skipping `>` inside braces (arrow functions, generics) and quotes.
 */
function readOpeningTag(content: string, start: number): string {
  let depth = 0;
  let quote: string | null = null;
  for (let index = start; index < content.length; index += 1) {
    const char = content[index];
    if (quote) {
      if (char === quote && content[index - 1] !== '\\') {
        quote = null;
      }
    } else if (char === '"' || char === "'" || char === '`') {
      quote = char;
    } else if (char === '{') {
      depth += 1;
    } else if (char === '}') {
      depth -= 1;
    } else if (char === '>' && depth === 0 && content[index - 1] !== '=') {
      return content.slice(start, index + 1);
    }
  }
  return content.slice(start);
}

/**
 * The right side of the screen belongs to the docked panel, and the left to
 * the rail, so a `Dialog` never opens as a left or right sheet on desktop. A
 * side placement is allowed only when it is phone-only (`md:hidden`, like the
 * mobile menu drawer in `AppLayout`). Anything else is a centered dialog.
 */
export function findDialogPlacementViolations(
  filePath: string,
  content: string,
): Violation[] {
  if (filePath.replaceAll('\\', '/').endsWith('/primitives/dialog.tsx')) {
    return [];
  }

  const violations: Violation[] = [];
  for (const match of content.matchAll(DIALOG_CONTENT_OPEN_PATTERN)) {
    const start = match.index ?? 0;
    const tag = readOpeningTag(content, start);
    if (!SIDE_PLACEMENT_PATTERN.test(tag) || PHONE_ONLY_PATTERN.test(tag)) {
      continue;
    }
    violations.push({
      file: path.relative(ROOT, filePath),
      line: content.slice(0, start).split('\n').length,
      reason:
        'A `Dialog` with `placement` left or right opens a side sheet. The right side is the docked panel only, so use the centered dialog (a `size` preset), or make a phone-only drawer with `md:hidden` like the mobile menu in `AppLayout`.',
    });
  }

  return violations;
}

function isAllowedDialogImportFile(filePath: string): boolean {
  const normalized = filePath.replaceAll('\\', '/');
  return ALLOWED_DIALOG_IMPORT_PATH_SEGMENTS.some((segment) =>
    normalized.includes(segment),
  );
}

function shouldAllowShowModal(filePath: string): boolean {
  const normalized = filePath.replaceAll('\\', '/');
  return normalized.includes('/packages/hooks/ui/use-command-palette-dialog/');
}

export function findViolations(
  filePath: string,
  content = readFileSync(filePath, 'utf-8'),
): Violation[] {
  const violations: Violation[] = [];

  if (!shouldAllowShowModal(filePath)) {
    for (const match of content.matchAll(SHOW_MODAL_PATTERN)) {
      const line = content.slice(0, match.index ?? 0).split('\n').length;
      violations.push({
        file: path.relative(ROOT, filePath),
        line,
        reason:
          'Avoid DOM-driven modal control (`showModal`). Use store-backed modal helper APIs.',
      });
    }
  }

  if (!isAllowedDialogImportFile(filePath)) {
    for (const match of content.matchAll(DIALOG_IMPORT_PATTERN)) {
      const line = content.slice(0, match.index ?? 0).split('\n').length;
      violations.push({
        file: path.relative(ROOT, filePath),
        line,
        reason:
          'Direct Radix dialog imports are restricted. Use the shared `@ui/primitives/dialog` (Dialog, DialogContent, DialogBody, DialogFooter).',
      });
    }
  }

  violations.push(...findOverlayViolations(filePath, content));
  violations.push(...findDialogBodyViolations(filePath, content));
  violations.push(...findDialogPlacementViolations(filePath, content));

  return violations;
}

function main(): void {
  const files = globSync(INCLUDE_GLOBS, {
    absolute: true,
    ignore: EXCLUDE_GLOBS,
    nodir: true,
  });

  const allViolations: Violation[] = [];
  for (const filePath of files) {
    allViolations.push(...findViolations(filePath));
  }

  if (allViolations.length > 0) {
    console.error('Modal architecture violations found.');
    for (const violation of allViolations) {
      console.error(
        `- ${violation.file}:${violation.line} — ${violation.reason}`,
      );
    }
    process.exit(1);
  }

  console.log('No modal architecture violations found.');
}

if (import.meta.main) {
  main();
}
