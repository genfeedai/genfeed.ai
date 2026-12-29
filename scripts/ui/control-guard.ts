/**
 * control-guard.ts — the single canonical UI raw-control scanner.
 *
 * Replaces three overlapping scanners that had separate scopes and separate
 * allowlists:
 *   - scripts/check-raw-button-usage.ts   (raw <button> + button-like <a>/<Link>)
 *   - scripts/check-raw-ui-controls.ts    (raw <input>/<select> + legacy form imports)
 *   - scripts/lint-no-raw-html.sh         (all raw HTML primitives + dead wrapper imports)
 *
 * One entrypoint, one allowlist (`ALLOWLIST` below), one candidate-discovery
 * path. Rule categories stay separate in the output. Both CI (repo-wide, no
 * args) and lint-staged (changed files passed as args) call this same file, so
 * the two enforcement surfaces can never drift out of sync again.
 *
 * Detection parity with the three predecessors is preserved category by
 * category: each category keeps its original include scope, exclusions, and
 * regexes. This is a consolidation of *where the rules live*, not a change to
 * *what the rules catch*.
 */

import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { globSync } from 'glob';
import ts from 'typescript';
import {
  parseSourceFile,
  scriptKindFor,
} from '../architecture/parse-source-file';

const logger = {
  error: (message: string) => console.error(`[control-guard] ${message}`),
  log: (message: string) => console.log(`[control-guard] ${message}`),
  warn: (message: string) => console.warn(`[control-guard] ${message}`),
};

// Categories

export type ControlGuardCategory =
  | 'raw-media'
  | 'raw-html'
  | 'form-spacing'
  | 'banned-import'
  | 'legacy-import'
  | 'raw-input'
  | 'raw-select'
  | 'raw-button'
  | 'styled-anchor'
  | 'tabs-bypass'
  | 'value-control-bypass';

export type ControlGuardSeverity = 'required' | 'advisory';

export type ControlGuardViolation = {
  category: ControlGuardCategory;
  file: string;
  line: number;
  severity: ControlGuardSeverity;
};

// The ONE allowlist
// Every tolerated-path / tolerated-file / native-exception decision lives here,
// grouped by the concern it serves. No other file carries UI-control allowlist
// state.
export const ALLOWLIST = {
  sharedMediaFiles: new Set<string>([
    // Stands in for next/image in the MCP card bundle.
    'apps/server/mcp/src/ui/next-image.tsx',
    // Stands in for next/image in the browser extension, which Next does not build.
    'apps/extension/src/components/ui/NextImage.tsx',
    'packages/ui/src/components/display/video-player/VideoPlayer.tsx',
    // A live MediaStream can only render through a media element's srcObject.
    'packages/ui/src/components/display/camera-preview/CameraPreview.tsx',
  ]),
  /**
   * Path segments where raw HTML primitives and dead-wrapper imports are the
   * legitimate implementation (the primitive wrappers themselves, editors,
   * form-field wrappers, etc.). Applied to `raw-html` and `banned-import`.
   * A file is skipped when its normalized path contains any of these.
   */
  primitiveWrapperSegments: [
    '/primitives/',
    '/buttons/base/',
    '/editors/',
    '/forms/inputs/',
    '/forms/selectors/',
    '/forms/upload/',
    '/forms/pickers/',
    '/display/table/',
    '/navigation/',
    '/feedback/',
    '/src/components/ui/',
  ],

  /**
   * Path segments where a native `<button>` / button-like anchor is acceptable.
   * Applied to `raw-button` and `styled-anchor`.
   */
  buttonPathSegments: ['/packages/ui/primitives/'],

  /**
   * Existing-debt baseline for `raw-button` / `styled-anchor`. These files are
   * grandfathered; new files are not. Kept as a set for O(1) membership.
   */
  buttonBaselineFiles: new Set<string>([
    'apps/web/app/(full-screen)/editor/page.tsx',
    'apps/marketing/app/(public)/agencies/agencies-content.tsx',
    'apps/marketing/app/(public)/articles/[slug]/article-detail.tsx',
    'apps/marketing/app/(public)/influencers/ai-influencers-content.tsx',
    'apps/marketing/src/components/home/_marketplace-cta.tsx',
    'apps/web/src/features/analytics/overview/analytics-overview.tsx',
    'apps/web/src/features/brands/components/latest-articles/BrandDetailLatestArticles.tsx',
    'apps/web/src/features/brands/components/latest-images/BrandDetailLatestImages.tsx',
    'apps/web/src/features/brands/components/latest-videos/BrandDetailLatestVideos.tsx',
    'apps/web/src/features/brands/components/sidebar/BrandDetailExternalLinksCard.tsx',
    'apps/web/src/features/ingredients/detail/ingredient-detail.tsx',
    'apps/web/src/features/studio/page/StudioPageContent.tsx',
  ]),

  /**
   * The one shared row of closable tabs. Applied to `tabs-bypass` by exact
   * path, so every other file, its neighbours included, still fails.
   */
  tabRowFiles: new Set<string>([
    'packages/ui/src/primitives/closable-tabs.tsx',
  ]),

  /**
   * `<input>` native types that are legitimate without a wrapper primitive.
   * Applied to `raw-input`.
   */
  allowedRawInputTypes: [/type=["']hidden["']/, /type=["']file["']/],

  /**
   * Guard-internal sources that legitimately embed the banned element/import
   * strings as rule *data* (regex literals). They are tooling, not shipped UI,
   * and must never be scanned or they would flag themselves. The `.test.` file
   * is already covered by the shared test-file exclusion.
   */
  selfReferenceFiles: new Set<string>(['scripts/ui/control-guard.ts']),
} as const;

// Shared scope helpers

const SHARED_EXCLUDE_SEGMENTS = ['/node_modules/', '/dist/', '/__mocks__/'];

function normalize(filePath: string): string {
  return filePath.replaceAll('\\', '/');
}

function isTestLike(rel: string): boolean {
  return (
    rel.includes('.test.') ||
    rel.includes('.spec.') ||
    rel.endsWith('.mdx') ||
    rel.endsWith('.md')
  );
}

function isGloballyExcluded(rel: string): boolean {
  const withLeadingSlash = `/${rel}`;
  return (
    isTestLike(rel) ||
    SHARED_EXCLUDE_SEGMENTS.some((segment) =>
      withLeadingSlash.includes(segment),
    )
  );
}

function hasExtension(rel: string, exts: readonly string[]): boolean {
  return exts.some((ext) => rel.endsWith(ext));
}

function hasPrefix(rel: string, prefixes: readonly string[]): boolean {
  return prefixes.some((prefix) => prefix === '' || rel.startsWith(prefix));
}

function containsSegment(rel: string, segments: readonly string[]): boolean {
  const withLeadingSlash = `/${rel}`;
  return segments.some((segment) =>
    segment.startsWith('/')
      ? withLeadingSlash.includes(segment)
      : rel.includes(segment),
  );
}

function lineOf(content: string, index: number): number {
  return content.slice(0, index).split('\n').length;
}

// Rule definitions

const APP_PAGES_PREFIXES = ['apps/web/'] as const;
const PRODUCT_UI_PREFIXES = [
  ...APP_PAGES_PREFIXES,
  'apps/server/mcp/src/ui/',
  'packages/agent/src/',
  'packages/ui/src/',
] as const;
const APP_PAGES_WORKFLOW_BUILDER_PREFIXES = [
  ...APP_PAGES_PREFIXES,
  'packages/ui/src/components/workflow-builder/',
] as const;
const JSX_EXTS = ['.tsx', '.jsx'] as const;

type Scope = {
  prefixes: readonly string[];
  exts: readonly string[];
  /** Extra path-segment exclusions on top of the shared ones. */
  excludeSegments?: readonly string[];
};

type Rule = {
  category: ControlGuardCategory;
  severity: ControlGuardSeverity;
  scope: Scope;
  detect: (rel: string, content: string) => number[]; // returns violating lines
};

function inScope(rel: string, scope: Scope): boolean {
  if (isGloballyExcluded(rel)) {
    return false;
  }
  if (!hasExtension(rel, scope.exts) || !hasPrefix(rel, scope.prefixes)) {
    return false;
  }
  if (scope.excludeSegments && containsSegment(rel, scope.excludeSegments)) {
    return false;
  }
  return true;
}

const RAW_BUTTON_PATTERN = /<button(\s|>)/g;
const STYLED_ANCHOR_PATTERN =
  /<(a|Link)\b[\s\S]*?className="([^"]+)"[\s\S]*?>/g;
const LEGACY_IMPORT_PATTERNS = [/@ui\/inputs\//g];
const RAW_INPUT_PATTERN = /<input\b[\s\S]*?>/g;
const RAW_SELECT_PATTERN = /<select\b[\s\S]*?>/g;
const RAW_HTML_ELEMENT_PATTERN =
  /<(input|button|textarea|select|dialog|table|details|summary|progress|hr|form|label)\b/g;
const BANNED_IMPORT_PATTERNS = [
  /@\/components\/ui\/input/g,
  /@\/components\/ui\/textarea/g,
  /@\/components\/ui\/select/g,
  /@\/features\/workflows\/components\/ui\/inputs\/input\/Input/g,
  /@\/features\/workflows\/components\/ui\/inputs\/textarea\/Textarea/g,
  /@\/features\/workflows\/components\/ui\/inputs\/select\/Select/g,
];
const TABS_BYPASS_PATTERNS = [
  /@radix-ui\/react-tabs/g,
  /role\s*=\s*(?:["']tab(?:list)?["']|\{["']tab(?:list)?["']\})/g,
];

// The value controls (switch, checkbox, radio group, slider, select) are built
// on ui-sdk, so the page agent can read and set them. A copy-pasted shadcn
// snippet imports the Radix or Base UI part instead and the agent cannot see it.
const VALUE_CONTROL_BYPASS_PATTERNS = [
  /@radix-ui\/react-(?:switch|checkbox|radio-group|slider|select)\b/g,
  /@base-ui(?:-components)?\/react\/(?:switch|checkbox|checkbox-group|radio|radio-group|slider|select)\b/g,
  /from\s+["']radix-ui["']/g,
];

function isButtonLikeClassName(className: string): boolean {
  const hasInlineLayout =
    className.includes('inline-flex') || className.includes('items-center');
  const hasButtonBox =
    className.includes('rounded') ||
    className.includes('border') ||
    className.includes('px-') ||
    className.includes('py-');
  const hasInteraction =
    className.includes('hover:bg') || className.includes('cursor-pointer');
  const hasButtonWeight =
    className.includes('font-medium') || className.includes('font-black');

  return hasInlineLayout && hasButtonBox && (hasInteraction || hasButtonWeight);
}

const NON_CODE_TOKEN_KINDS = new Set<ts.SyntaxKind>([
  ts.SyntaxKind.MultiLineCommentTrivia,
  ts.SyntaxKind.SingleLineCommentTrivia,
  ts.SyntaxKind.StringLiteral,
  ts.SyntaxKind.NoSubstitutionTemplateLiteral,
  ts.SyntaxKind.TemplateHead,
  ts.SyntaxKind.TemplateMiddle,
  ts.SyntaxKind.TemplateTail,
]);

/** Return whether a regex match is inside a comment or string token. */
function isCommentedMatch(content: string, index: number): boolean {
  const scanner = ts.createScanner(
    ts.ScriptTarget.Latest,
    false,
    ts.LanguageVariant.JSX,
    content,
  );
  let token = scanner.scan();
  while (token !== ts.SyntaxKind.EndOfFileToken) {
    const tokenStart = scanner.getTokenPos();
    const tokenEnd = scanner.getTextPos();
    if (index >= tokenStart && index < tokenEnd) {
      return NON_CODE_TOKEN_KINDS.has(token);
    }
    if (tokenStart > index) {
      return false;
    }
    token = scanner.scan();
  }
  return false;
}

// Form spacing
// One owner per level: Field spaces label → control → error, Form spaces the
// fields, and the modal and dialog bodies space their blocks and footers. A
// stack class on Form, a vertical margin on a header, footer, or field-level
// element, or a vertical margin on a direct child of a stack owner re-owns that
// space.

/** Elements whose own spacing comes from the stack that renders them. */
const MARGIN_FREE_TAGS = new Set([
  'ModalActions',
  'Modal.Header',
  'Modal.Footer',
  'DialogFooter',
  'DialogHeader',
  'FormControl',
  'Field',
  'Label',
]);
/** Elements that space their direct children with a gap. */
const STACK_OWNER_TAGS = new Set([
  'Form',
  'Modal',
  'Modal.Content',
  'DialogContent',
]);
const FORM_SPACING_TAG_PATTERN =
  /<(Form|Modal|DialogContent|ModalActions|DialogFooter|DialogHeader|FormControl|Field|Label)\b/;
// Variant prefixes may be arbitrary (`data-[state=open]:`, `[&>*]:`).
const STACK_CLASS_PATTERN =
  /(?:^|\s)(?:[^\s:]+:)*(?:space-y|gap-y|gap(?!-x))-\S+/;
const VERTICAL_MARGIN_PATTERN = /(?:^|\s)(?:[^\s:]+:)*-?(?:m|mt|mb|my)-\S+/;

/** Every string a className initializer can produce, joined for matching. */
function classNameText(initializer: ts.Node): string {
  const parts: string[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
      parts.push(node.text);
      return;
    }
    if (ts.isTemplateExpression(node)) {
      parts.push(node.head.text);
      for (const span of node.templateSpans) {
        visit(span.expression);
        parts.push(span.literal.text);
      }
      return;
    }
    ts.forEachChild(node, visit);
  };
  visit(initializer);
  return parts.join(' ');
}

function readJsxAttributes(
  element: ts.JsxOpeningLikeElement,
  source: ts.SourceFile,
): { className: string; spacing?: string } {
  let className = '';
  let spacing: string | undefined;
  for (const property of element.attributes.properties) {
    if (!ts.isJsxAttribute(property) || !property.initializer) {
      continue;
    }
    const name = property.name.getText(source);
    if (name === 'className') {
      className = classNameText(property.initializer);
    } else if (name === 'spacing') {
      // `spacing="none"` and `spacing={'none'}` are the same declaration.
      const value = ts.isJsxExpression(property.initializer)
        ? property.initializer.expression
        : property.initializer;
      if (value && ts.isStringLiteralLike(value)) {
        spacing = value.text;
      }
    }
  }
  return { className, spacing };
}

/**
 * JSX elements a stack lays out directly: its element children, including
 * those rendered through fragments, `cond && <X />`, and `cond ? <X /> : <Y />`.
 */
function directJsxChildren(
  element: ts.JsxElement | ts.JsxFragment,
): ts.JsxOpeningLikeElement[] {
  const children: ts.JsxOpeningLikeElement[] = [];
  const collect = (node: ts.Node): void => {
    if (ts.isJsxElement(node)) {
      children.push(node.openingElement);
    } else if (ts.isJsxSelfClosingElement(node)) {
      children.push(node);
    } else if (ts.isJsxFragment(node)) {
      node.children.forEach(collect);
    } else if (ts.isJsxExpression(node) && node.expression) {
      collect(node.expression);
    } else if (ts.isParenthesizedExpression(node)) {
      collect(node.expression);
    } else if (
      ts.isBinaryExpression(node) &&
      node.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken
    ) {
      collect(node.right);
    } else if (ts.isConditionalExpression(node)) {
      collect(node.whenTrue);
      collect(node.whenFalse);
    }
  };
  element.children.forEach(collect);
  return children;
}

function detectFormSpacing(rel: string, content: string): number[] {
  if (!FORM_SPACING_TAG_PATTERN.test(content)) {
    return [];
  }
  const source = parseSourceFile(rel, content, true, scriptKindFor(rel));
  const lines = new Set<number>();
  const flag = (node: ts.Node): void => {
    lines.add(
      source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1,
    );
  };
  const visit = (node: ts.Node): void => {
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      const tag = node.tagName.getText(source);
      const { className, spacing } = readJsxAttributes(node, source);
      if (
        tag === 'Form' &&
        spacing !== 'none' &&
        STACK_CLASS_PATTERN.test(className)
      ) {
        flag(node);
      }
      if (
        MARGIN_FREE_TAGS.has(tag) &&
        VERTICAL_MARGIN_PATTERN.test(className)
      ) {
        flag(node);
      }
    }
    if (ts.isJsxElement(node)) {
      const tag = node.openingElement.tagName.getText(source);
      const { spacing } = readJsxAttributes(node.openingElement, source);
      if (
        STACK_OWNER_TAGS.has(tag) &&
        !(tag === 'Form' && spacing === 'none')
      ) {
        for (const child of directJsxChildren(node)) {
          if (
            VERTICAL_MARGIN_PATTERN.test(
              readJsxAttributes(child, source).className,
            )
          ) {
            flag(child);
          }
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return [...lines].sort((a, b) => a - b);
}

function isButtonAllowed(rel: string): boolean {
  return (
    containsSegment(rel, ALLOWLIST.buttonPathSegments) ||
    ALLOWLIST.buttonBaselineFiles.has(rel)
  );
}

function matchLines(content: string, pattern: RegExp): number[] {
  const lines: number[] = [];
  for (const match of content.matchAll(pattern)) {
    lines.push(lineOf(content, match.index ?? 0));
  }
  return lines;
}

const RULES: readonly Rule[] = [
  {
    category: 'raw-media',
    severity: 'required',
    scope: {
      prefixes: [...PRODUCT_UI_PREFIXES, 'packages/workflows/src/ui/'],
      exts: JSX_EXTS,
    },
    detect: (rel, content) => {
      if (ALLOWLIST.sharedMediaFiles.has(rel)) return [];
      const source = parseSourceFile(rel, content, true, scriptKindFor(rel));
      const lines: number[] = [];
      const visit = (node: ts.Node): void => {
        if (
          (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) &&
          ['img', 'video', 'audio'].includes(node.tagName.getText(source))
        ) {
          lines.push(
            source.getLineAndCharacterOfPosition(node.getStart(source)).line +
              1,
          );
        }
        ts.forEachChild(node, visit);
      };
      visit(source);
      return lines;
    },
  },
  {
    category: 'raw-button',
    severity: 'advisory',
    scope: { prefixes: APP_PAGES_PREFIXES, exts: JSX_EXTS },
    detect: (rel, content) =>
      isButtonAllowed(rel) ? [] : matchLines(content, RAW_BUTTON_PATTERN),
  },
  {
    category: 'styled-anchor',
    severity: 'advisory',
    scope: { prefixes: APP_PAGES_PREFIXES, exts: JSX_EXTS },
    detect: (rel, content) => {
      if (isButtonAllowed(rel)) {
        return [];
      }
      const lines: number[] = [];
      for (const match of content.matchAll(STYLED_ANCHOR_PATTERN)) {
        if (isButtonLikeClassName(match[2] ?? '')) {
          lines.push(lineOf(content, match.index ?? 0));
        }
      }
      return lines;
    },
  },
  {
    category: 'legacy-import',
    severity: 'required',
    scope: { prefixes: APP_PAGES_WORKFLOW_BUILDER_PREFIXES, exts: JSX_EXTS },
    detect: (_rel, content) =>
      LEGACY_IMPORT_PATTERNS.flatMap((pattern) => matchLines(content, pattern)),
  },
  {
    category: 'raw-input',
    severity: 'required',
    scope: { prefixes: APP_PAGES_WORKFLOW_BUILDER_PREFIXES, exts: JSX_EXTS },
    detect: (_rel, content) => {
      const lines: number[] = [];
      for (const match of content.matchAll(RAW_INPUT_PATTERN)) {
        const index = match.index ?? 0;
        if (isCommentedMatch(content, index)) {
          continue;
        }
        if (
          ALLOWLIST.allowedRawInputTypes.some((pattern) =>
            pattern.test(match[0]),
          )
        ) {
          continue;
        }
        lines.push(lineOf(content, index));
      }
      return lines;
    },
  },
  {
    category: 'raw-select',
    severity: 'required',
    scope: { prefixes: APP_PAGES_WORKFLOW_BUILDER_PREFIXES, exts: JSX_EXTS },
    detect: (_rel, content) => {
      const lines: number[] = [];
      for (const match of content.matchAll(RAW_SELECT_PATTERN)) {
        const index = match.index ?? 0;
        if (isCommentedMatch(content, index)) {
          continue;
        }
        lines.push(lineOf(content, index));
      }
      return lines;
    },
  },
  {
    category: 'raw-html',
    severity: 'required',
    scope: {
      prefixes: [''],
      exts: ['.tsx'],
      excludeSegments: ALLOWLIST.primitiveWrapperSegments,
    },
    detect: (_rel, content) => {
      const lines: number[] = [];
      for (const match of content.matchAll(RAW_HTML_ELEMENT_PATTERN)) {
        const index = match.index ?? 0;
        // Ignore matches inside JSX comments {/* ... */}, matching the crude
        // but effective line filter used by the predecessor shell guard.
        if (isCommentedMatch(content, index)) {
          continue;
        }
        lines.push(lineOf(content, index));
      }
      return lines;
    },
  },
  {
    category: 'form-spacing',
    severity: 'required',
    // Only the primitives define spacing; every other surface consumes it.
    scope: {
      prefixes: [''],
      exts: ['.tsx'],
      excludeSegments: ['/primitives/'],
    },
    detect: detectFormSpacing,
  },
  {
    category: 'tabs-bypass',
    severity: 'required',
    scope: { prefixes: PRODUCT_UI_PREFIXES, exts: JSX_EXTS },
    detect: (rel, content) =>
      ALLOWLIST.tabRowFiles.has(rel)
        ? []
        : TABS_BYPASS_PATTERNS.flatMap((pattern) =>
            matchLines(content, pattern),
          ),
  },
  {
    category: 'value-control-bypass',
    severity: 'required',
    scope: { prefixes: PRODUCT_UI_PREFIXES, exts: JSX_EXTS },
    detect: (_rel, content) =>
      VALUE_CONTROL_BYPASS_PATTERNS.flatMap((pattern) =>
        matchLines(content, pattern),
      ),
  },
  {
    category: 'banned-import',
    severity: 'required',
    scope: {
      prefixes: [''],
      exts: ['.ts', '.tsx'],
      excludeSegments: ALLOWLIST.primitiveWrapperSegments,
    },
    detect: (_rel, content) =>
      BANNED_IMPORT_PATTERNS.flatMap((pattern) => matchLines(content, pattern)),
  },
] as const;

// Detection core (pure; unit-tested directly)

/**
 * Run every rule over an explicit list of repo-relative files. This is the pure
 * heart of the guard: no filesystem discovery, no git, no cwd assumptions
 * beyond `rootDir` for reading. Both CLI modes funnel into this.
 */
export function detectViolations(
  files: readonly string[],
  rootDir: string,
): ControlGuardViolation[] {
  const violations: ControlGuardViolation[] = [];
  const seen = new Set<string>();

  for (const rawFile of files) {
    const rel = normalize(
      path.relative(rootDir, path.resolve(rootDir, rawFile)),
    );
    if (seen.has(rel) || ALLOWLIST.selfReferenceFiles.has(rel)) {
      continue;
    }
    seen.add(rel);

    const applicable = RULES.filter((rule) => inScope(rel, rule.scope));
    if (applicable.length === 0) {
      continue;
    }

    let content: string;
    try {
      content = readFileSync(path.resolve(rootDir, rel), 'utf-8');
    } catch {
      continue; // deleted/unreadable staged path — nothing to scan
    }

    for (const rule of applicable) {
      for (const line of rule.detect(rel, content)) {
        violations.push({
          category: rule.category,
          file: rel,
          line,
          severity: rule.severity,
        });
      }
    }
  }

  return violations.sort(
    (a, b) =>
      a.category.localeCompare(b.category) ||
      a.file.localeCompare(b.file) ||
      a.line - b.line,
  );
}

// Candidate discovery (repo-wide / CI mode)

// Union of the bounded rule scopes — globbed in full so button-like anchors
// (which carry no element tag for git-grep to key on) are never missed.
const BOUNDED_GLOBS = [
  'apps/web/**/*.{tsx,jsx}',
  'packages/agent/src/**/*.{tsx,jsx}',
  'packages/ui/src/**/*.{tsx,jsx}',
  'packages/ui/src/components/workflow-builder/**/*.{tsx,jsx}',
  'packages/workflows/src/ui/**/*.{tsx,jsx}',
];
const BOUNDED_GLOB_IGNORE = [
  '**/*.test.*',
  '**/*.spec.*',
  '**/*.mdx',
  '**/*.md',
  '**/node_modules/**',
  '**/dist/**',
  '**/__mocks__/**',
];

// Cheap first-pass filter for the repo-wide rules (raw-html + banned-import).
// `git grep` ignores `\b`, so the anchors are dropped here; the precise per-file
// regexes re-narrow. Over-inclusion only adds candidates the detector clears.
function repoWideGitGrepFilter(): string {
  const elements =
    'input|button|textarea|select|dialog|table|details|summary|progress|hr|form';
  const formSpacingTags =
    'Form|Modal|DialogContent|ModalActions|DialogFooter|DialogHeader|FormControl|Field|Label';
  const imports = [
    '@/components/ui/input',
    '@/components/ui/textarea',
    '@/components/ui/select',
    '@/features/workflows/components/ui/inputs/input/Input',
    '@/features/workflows/components/ui/inputs/textarea/Textarea',
    '@/features/workflows/components/ui/inputs/select/Select',
    '@radix-ui/react-tabs',
    '@radix-ui/react-(switch|checkbox|radio-group|slider|select)',
    '@base-ui',
    'radix-ui',
    'role=',
  ].join('|');
  return `<(${elements})|<(${formSpacingTags})|${imports}`;
}

function tryGitGrepCandidates(rootDir: string): string[] | null {
  const result = spawnSync(
    'git',
    ['grep', '-lE', repoWideGitGrepFilter(), '--', '*.ts', '*.tsx'],
    { cwd: rootDir, encoding: 'utf8' },
  );
  // git grep: 0 = matches, 1 = no matches (still a valid empty result),
  // >1 or spawn failure (e.g. not a git repo) = fall back to glob.
  if (result.error || result.status === null || result.status > 1) {
    return null;
  }
  return result.stdout.split('\n').filter(Boolean);
}

function globRepoWideCandidates(rootDir: string): string[] {
  return globSync(['**/*.{ts,tsx,jsx}'], {
    cwd: rootDir,
    ignore: BOUNDED_GLOB_IGNORE,
    nodir: true,
  });
}

function discoverCandidates(rootDir: string): string[] {
  const bounded = globSync(BOUNDED_GLOBS, {
    cwd: rootDir,
    ignore: BOUNDED_GLOB_IGNORE,
    nodir: true,
  });
  const repoWide =
    tryGitGrepCandidates(rootDir) ?? globRepoWideCandidates(rootDir);
  return [...new Set([...bounded, ...repoWide])];
}

// Public run entrypoint

export type RunOptions = {
  /** Explicit file list (lint-staged / tests). Omit for repo-wide discovery. */
  files?: readonly string[];
  rootDir?: string;
};

export function runControlGuard(options: RunOptions = {}): {
  violations: ControlGuardViolation[];
} {
  const rootDir = options.rootDir ?? process.cwd();
  const files = options.files ?? discoverCandidates(rootDir);
  return { violations: detectViolations(files, rootDir) };
}

// Reporting

const CATEGORY_ORDER: readonly ControlGuardCategory[] = [
  'raw-media',
  'raw-html',
  'form-spacing',
  'banned-import',
  'legacy-import',
  'raw-input',
  'raw-select',
  'tabs-bypass',
  'value-control-bypass',
  'raw-button',
  'styled-anchor',
];

const CATEGORY_HINTS: Record<ControlGuardCategory, string> = {
  'raw-media': 'Use shared media components instead of raw media elements.',
  'raw-html': 'Use @ui/primitives/* instead of raw HTML elements.',
  'form-spacing':
    'Form and the modal body own the rhythm between their children (Form spacing="default" | "section"); their direct children, ModalActions, DialogHeader, DialogFooter, FormControl, Field, and Label carry no vertical margin.',
  'banned-import':
    'Import primitives from @ui/primitives/*, not dead wrappers.',
  'legacy-import': 'Replace @ui/inputs/* legacy imports with @ui/primitives/*.',
  'raw-input': 'Use the shared Input primitive (hidden/file inputs excepted).',
  'raw-select': 'Use the shared Select primitive.',
  'tabs-bypass':
    'Use SegmentedControl from @ui/primitives/segmented-control for views of one thing, or ClosableTabs from @ui/primitives/closable-tabs for tabs people open and close, instead of @radix-ui/react-tabs or hand-rolled tab semantics.',
  'value-control-bypass':
    'Use Switch, Checkbox, RadioGroup, Slider or Select from @ui/primitives/*: they are built on ui-sdk, so the page agent can read and set them. Do not import the Radix or Base UI part.',
  'raw-button': 'Use the shared Button primitive.',
  'styled-anchor': 'Use Button/AppLink instead of a button-styled anchor.',
};

function reportAndExit(violations: ControlGuardViolation[]): void {
  const required = violations.filter((v) => v.severity === 'required');
  const advisory = violations.filter((v) => v.severity === 'advisory');

  const byCategory = new Map<ControlGuardCategory, ControlGuardViolation[]>();
  for (const violation of violations) {
    const bucket = byCategory.get(violation.category) ?? [];
    bucket.push(violation);
    byCategory.set(violation.category, bucket);
  }

  for (const category of CATEGORY_ORDER) {
    const bucket = byCategory.get(category);
    if (!bucket || bucket.length === 0) {
      continue;
    }
    const severity = bucket[0]?.severity ?? 'required';
    const emit = severity === 'required' ? logger.error : logger.warn;
    emit(
      `${category} (${severity}): ${bucket.length} violation(s). ${CATEGORY_HINTS[category]}`,
    );
    for (const violation of bucket) {
      emit(`  - ${violation.file}:${violation.line}`);
    }
  }

  if (required.length > 0) {
    logger.error(
      `Failed: ${required.length} required UI-control violation(s). Use @ui/primitives/*.`,
    );
    process.exit(1);
  }

  if (advisory.length > 0) {
    logger.warn(
      `Required UI-control guards passed. ${advisory.length} advisory violation(s) reported as existing debt.`,
    );
    process.exit(0);
  }

  logger.log('No raw UI controls found.');
}

function isMainModule(): boolean {
  const entryPoint = process.argv[1];
  return Boolean(entryPoint) && path.resolve(entryPoint) === __filename;
}

if (isMainModule()) {
  // No args → repo-wide (CI). File args → changed-files mode (lint-staged).
  const fileArgs = process.argv.slice(2).filter((arg) => !arg.startsWith('-'));
  const { violations } = runControlGuard(
    fileArgs.length > 0 ? { files: fileArgs } : {},
  );
  reportAndExit(violations);
}
