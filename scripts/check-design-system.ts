import { execFileSync } from 'node:child_process';
import {
  existsSync,
  lstatSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import { PLATFORM_COLORS } from '../packages/contracts/src/constants/platform-colors';
import { categoricalColorTokens } from '../packages/ui/src/core/categorical';
import { semanticColorTokens } from '../packages/ui/src/core/colors';
import {
  elevationTokens,
  focusTokens,
} from '../packages/ui/src/core/elevation';
import { motionTokens } from '../packages/ui/src/core/motion';
import { radiusTokens } from '../packages/ui/src/core/radius';
import {
  neutralAlphaScale,
  neutralScale,
} from '../packages/ui/src/core/scales';
import { sizingTokens } from '../packages/ui/src/core/sizing';
import { spacingTokens } from '../packages/ui/src/core/spacing';
import { typographyTokens } from '../packages/ui/src/core/typography';
import {
  parseSourceFile,
  scriptKindFor,
} from './architecture/parse-source-file';
import {
  loadDesignEvalScenario,
  validateDesignEvalScenario,
} from './design-eval/contract';

const UPPERCASE_LETTERS_PATTERN = /[A-Z]/g;
const WHITESPACE_RUNS_PATTERN = /\s+/g;
const LEADING_TOKEN_PUNCTUATION_PATTERN = /^[,;()]+/u;
const TRAILING_TOKEN_PUNCTUATION_PATTERN = /[,;()]+$/u;
const LEADING_BANG_PATTERN = /^!/u;
const RAW_CHROME_COLOR_CLASS_PATTERN =
  /^(?:bg-white|text-black|text-white|bg-black)(?:\/(?:\d+|\[[^\]]+\]))?$/u;
const TOKEN_SEPARATOR_PATTERN = /[\s"'`{}]+/u;
const LEADING_TOKEN_MODIFIERS_PATTERN = /^[,;()!]+/u;
const WHITESPACE_RUN_PATTERN = /\s+/u;
const ARBITRARY_TEXT_SIZE_PATTERN =
  /^text-\[(\d*\.?\d+)(px|rem)\](?:\/[^\s]+)?$/u;
const LEADING_WHITESPACE_PATTERN = /^\s/u;
const TRAILING_WHITESPACE_PATTERN = /\s$/u;
const ARBITRARY_TRACKING_PATTERN = /^tracking-\[(-\d*\.?\d+)em\]$/u;
const CONTROL_SCALE_NAME_PATTERN = /(?:height|size|variant)/iu;
const CONTROL_SCALE_KEY_PATTERN = /^(?:height|size|variants)$/iu;
const HARDCODED_COLOR_PATTERN =
  /#[0-9a-fA-F]{3,8}\b|rgba\(\s*\d+\s*,\s*\d+\s*,\s*\d+/u;

const rootDir = process.cwd();
const DESIGN_SYSTEM_BASELINE_VERSION = 1;
const DESIGN_SYSTEM_BASELINE_PATH = path.join(
  rootDir,
  'scripts/design-system.baseline.json',
);

export type DesignSystemFindingKind =
  | 'heavy-weight'
  | 'field-focus-ring'
  | 'off-contract-focus-ring'
  | 'off-ladder-opacity'
  | 'off-scale-icon-size'
  | 'off-scale-text-size'
  | 'off-token-tracking'
  | 'palette-color'
  | 'raw-chrome-color'
  | 'sub-11-text'
  | 'tight-tracking'
  | 'undersized-control-height';

export type DesignSystemFinding = {
  file: string;
  kind: DesignSystemFindingKind;
  line: number;
  source: string;
  token: string;
};

export type DesignSystemBaseline = {
  version: typeof DESIGN_SYSTEM_BASELINE_VERSION;
  files: Record<string, Partial<Record<DesignSystemFindingKind, number>>>;
};

export type DesignSystemBaselineDrift = {
  actual: number;
  baseline: number;
  file: string;
  kind: DesignSystemFindingKind;
};

export type DesignSystemBaselineDiff = {
  regressions: DesignSystemBaselineDrift[];
  stale: DesignSystemBaselineDrift[];
};

function readRepoFile(filePath: string): string {
  return readFileSync(path.join(rootDir, filePath), 'utf8');
}

function cssName(tokenName: string): string {
  return tokenName.replace(
    UPPERCASE_LETTERS_PATTERN,
    (match) => `-${match.toLowerCase()}`,
  );
}

function assertContains(
  content: string,
  expected: string,
  failures: string[],
  label: string,
): void {
  const normalizedContent = content
    .replace(WHITESPACE_RUNS_PATTERN, ' ')
    .replaceAll('"', "'");
  const normalizedExpected = expected
    .replace(WHITESPACE_RUNS_PATTERN, ' ')
    .replaceAll('"', "'");

  if (
    !content.includes(expected) &&
    !normalizedContent.includes(normalizedExpected)
  ) {
    failures.push(`${label}: missing ${expected}`);
  }
}

function collectFiles(dir: string, extensions: Set<string>): string[] {
  if (!existsSync(dir)) {
    return [];
  }

  const results: string[] = [];

  for (const entry of readdirSync(dir)) {
    const absolutePath = path.join(dir, entry);
    const stat = lstatSync(absolutePath);

    if (stat.isSymbolicLink()) {
      continue;
    }

    if (stat.isDirectory()) {
      if (
        entry === 'node_modules' ||
        entry === 'dist' ||
        entry === 'build' ||
        entry === '.next'
      ) {
        continue;
      }

      results.push(...collectFiles(absolutePath, extensions));
      continue;
    }

    if (extensions.has(path.extname(entry))) {
      results.push(absolutePath);
    }
  }

  return results;
}

// Raw black/white is guarded everywhere the palette guard runs: chrome uses the
// ladder and semantic tokens, and media overlays opt out with the marker.
export const APP_CHROME_COLOR_SURFACES: Array<{
  root: string;
  fileNamePattern?: RegExp;
}> = [
  'apps/web',
  'apps/marketing',
  'apps/extension',
  'packages/agent',
  'packages/helpers/src',
  'packages/ui/src',
  'packages/workflows/src',
].map((root) => ({ root }));

const APP_CHROME_COLOR_ALLOW_MARKER = 'design-system-allow-content-color';
/** The marker counts only with a reason: `design-system-allow-content-color -- scrim over media`. */
const APP_CHROME_COLOR_ALLOW_PATTERN =
  /design-system-allow-content-color\s+--\s+\S/u;

function hasContentColorAllowance(line: string): boolean {
  return APP_CHROME_COLOR_ALLOW_PATTERN.test(line);
}

function isExcludedSourceFile(relativePath: string): boolean {
  return (
    relativePath.endsWith('.test.ts') ||
    relativePath.endsWith('.test.tsx') ||
    relativePath.endsWith('.spec.ts') ||
    relativePath.endsWith('.spec.tsx') ||
    relativePath.split(path.sep).includes('tests')
  );
}

function isRawChromeColorToken(token: string): boolean {
  const normalizedToken = token
    .replace(LEADING_TOKEN_PUNCTUATION_PATTERN, '')
    .replace(TRAILING_TOKEN_PUNCTUATION_PATTERN, '')
    .replace(LEADING_BANG_PATTERN, '');
  const baseToken = normalizedToken.split(':').at(-1) ?? normalizedToken;

  return RAW_CHROME_COLOR_CLASS_PATTERN.test(baseToken);
}

export function findRawChromeColorTokens(line: string): string[] {
  if (hasContentColorAllowance(line)) {
    return [];
  }

  return line.split(TOKEN_SEPARATOR_PATTERN).filter(isRawChromeColorToken);
}

function findAppChromeRawColorFindings(): DesignSystemFinding[] {
  const findings: DesignSystemFinding[] = [];
  const seenFiles = new Set<string>();

  for (const surface of APP_CHROME_COLOR_SURFACES) {
    const files = collectFiles(
      path.join(rootDir, surface.root),
      new Set(['.ts', '.tsx', '.js', '.jsx']),
    );

    for (const filePath of files) {
      const relativePath = path.relative(rootDir, filePath);
      if (seenFiles.has(relativePath) || isExcludedSourceFile(relativePath)) {
        continue;
      }

      if (
        surface.fileNamePattern &&
        !surface.fileNamePattern.test(path.basename(relativePath))
      ) {
        continue;
      }

      seenFiles.add(relativePath);
      const content = readFileSync(filePath, 'utf8');
      const lines = content.split('\n');

      lines.forEach((line, index) => {
        const tokens = findRawChromeColorTokens(line);
        if (tokens.length === 0) {
          return;
        }

        for (const token of tokens) {
          findings.push({
            file: relativePath,
            kind: 'raw-chrome-color',
            line: index + 1,
            source: line.trim(),
            token,
          });
        }
      });
    }
  }

  return findings;
}

/**
 * Colour enters through four doors (DESIGN.md "Color Entry"): content, platform
 * identifiers (`*-platform-*`), semantic status (`success` / `warning` /
 * `destructive` / `info`) and the categorical palette (`*-categorical-*`).
 * Tailwind's built-in hue and neutral ramps are none of them: they are not
 * theme-aware, so they either vanish in one theme or need a `dark:` override,
 * which DESIGN.md also bans. The only `dark:` variants left are image
 * inversion (`dark:invert`) and the typography plugin's `dark:prose-invert`.
 */
const PALETTE_COLOR_ROOTS = APP_CHROME_COLOR_SURFACES.map(
  (surface) => surface.root,
);
const PALETTE_COLOR_PATTERN =
  /^(?:bg|text|border(?:-[trblxy])?|ring|ring-offset|outline|fill|stroke|from|via|to|shadow|decoration|divide|accent|caret|placeholder)-(?:red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose|slate|zinc|neutral|stone)-\d{2,3}(?:\/(?:\d+|\[[^\]]+\]))?$/u;
const ALLOWED_DARK_VARIANT_UTILITIES = new Set(['invert', 'prose-invert']);

export function findPaletteColorTokens(line: string): string[] {
  if (hasContentColorAllowance(line)) {
    return [];
  }

  return line.split(TOKEN_SEPARATOR_PATTERN).filter((rawToken) => {
    const token = rawToken
      .replace(LEADING_TOKEN_MODIFIERS_PATTERN, '')
      .replace(TRAILING_TOKEN_PUNCTUATION_PATTERN, '');
    const variants = token.split(':');
    const baseToken = (variants.pop() ?? token).replace(
      LEADING_BANG_PATTERN,
      '',
    );
    if (variants.includes('dark')) {
      return baseToken !== '' && !ALLOWED_DARK_VARIANT_UTILITIES.has(baseToken);
    }
    return PALETTE_COLOR_PATTERN.test(baseToken);
  });
}

function findPaletteColorFindings(): DesignSystemFinding[] {
  const findings: DesignSystemFinding[] = [];

  for (const root of PALETTE_COLOR_ROOTS) {
    const files = collectFiles(
      path.join(rootDir, root),
      new Set(['.ts', '.tsx', '.js', '.jsx']),
    );

    for (const filePath of files) {
      const relativePath = path.relative(rootDir, filePath);
      if (isExcludedSourceFile(relativePath)) {
        continue;
      }

      readFileSync(filePath, 'utf8')
        .split('\n')
        .forEach((line, index) => {
          for (const token of findPaletteColorTokens(line)) {
            findings.push({
              file: relativePath,
              kind: 'palette-color',
              line: index + 1,
              source: line.trim(),
              token,
            });
          }
        });
    }
  }

  return findings;
}

const CONTROL_HEIGHT_TOKENS = new Set(['h-6', 'h-7']);
// Icons ride the 14 / 16 / 20px scale (size-3.5 / size-4 / size-5).
const OFF_SCALE_ICON_SIZE_TOKENS = new Set([
  'size-3',
  'h-3',
  'w-3',
  'size-6',
  'h-6',
  'w-6',
]);

function lucideIconNames(sourceFile: ts.SourceFile): Set<string> {
  const names = new Set<string>();
  for (const statement of sourceFile.statements) {
    if (
      !ts.isImportDeclaration(statement) ||
      !ts.isStringLiteral(statement.moduleSpecifier) ||
      statement.moduleSpecifier.text !== 'lucide-react'
    ) {
      continue;
    }
    const bindings = statement.importClause?.namedBindings;
    if (bindings && ts.isNamedImports(bindings)) {
      for (const element of bindings.elements) {
        if (!element.isTypeOnly) {
          names.add(element.name.text);
        }
      }
    }
  }
  return names;
}
const CONTROL_COMPONENT_NAME_PATTERN =
  /(?:Action|Button|Combobox|CommandItem|Control|Input|Link|MenuItem|SearchBar|Searchbar|Select|Tab|TabsTrigger|Textarea|Toggle|Trigger)$/u;
const CONTROL_SOURCE_FILE_PATTERN =
  /(?:action|button|combobox|control|dropdown|input|menu|searchbar|select|sidebar|tab|textarea|toggle|trigger)/iu;
const NATIVE_CONTROL_NAMES = new Set([
  'a',
  'button',
  'input',
  'select',
  'textarea',
]);
const PACKAGE_UI_EXTENSIONS = new Set(['.js', '.jsx', '.ts', '.tsx']);
const DESIGN_SYSTEM_FINDING_KINDS: readonly DesignSystemFindingKind[] = [
  'field-focus-ring',
  'heavy-weight',
  'off-contract-focus-ring',
  'off-ladder-opacity',
  'off-scale-icon-size',
  'off-scale-text-size',
  'off-token-tracking',
  'palette-color',
  'raw-chrome-color',
  'sub-11-text',
  'tight-tracking',
  'undersized-control-height',
];

function baseClassToken(token: string): string {
  const normalized = token.replace(LEADING_BANG_PATTERN, '');
  return (
    normalized.split(':').at(-1)?.replace(LEADING_BANG_PATTERN, '') ??
    normalized
  );
}

function classTokens(value: string): string[] {
  return value.split(WHITESPACE_RUN_PATTERN).filter(Boolean);
}

function isSubElevenArbitraryTextToken(token: string): boolean {
  const match = ARBITRARY_TEXT_SIZE_PATTERN.exec(baseClassToken(token));
  if (!match) {
    return false;
  }

  const value = Number(match[1]);
  const pixels = match[2] === 'rem' ? value * 16 : value;
  return Number.isFinite(pixels) && pixels < 11;
}

const OPACITY_LADDER_STOPS = new Set([
  0, 5, 10, 20, 40, 50, 60, 70, 80, 90, 100,
]);
const OPACITY_COLOR_UTILITY_PATTERN =
  /^(?:bg|text|border(?:-[xytblrse])?|from|via|to|ring|shadow|fill|stroke|divide|outline|decoration|placeholder|accent|caret)-(?:([a-z][\w-]*)|\[[^\]]+\])\/(\[[\d.]+%?\]|\d+(?:\.\d+)?)$/u;
const OPACITY_NON_COLOR_NAMES = new Set([
  '2xl',
  '2xs',
  '3xl',
  '4xl',
  '5xl',
  '6xl',
  '7xl',
  '8xl',
  '9xl',
  'base',
  'inner',
  'lg',
  'md',
  'none',
  'sm',
  'xl',
  'xs',
]);

function stripVariants(token: string): string {
  let depth = 0;
  let start = 0;
  for (let index = 0; index < token.length; index += 1) {
    const char = token[index];
    if (char === '[') {
      depth += 1;
    } else if (char === ']') {
      depth -= 1;
    } else if (char === ':' && depth === 0) {
      start = index + 1;
    }
  }
  return token.slice(start).replace(LEADING_BANG_PATTERN, '');
}

export function isOffLadderOpacityToken(token: string): boolean {
  const match = OPACITY_COLOR_UTILITY_PATTERN.exec(stripVariants(token));
  if (!match || (match[1] && OPACITY_NON_COLOR_NAMES.has(match[1]))) {
    return false;
  }

  const modifier = match[2];
  const isBracketed = modifier.startsWith('[');
  const raw = isBracketed ? modifier.slice(1, -1) : modifier;
  const isPercent = raw.endsWith('%');
  const value = Number(isPercent ? raw.slice(0, -1) : raw);
  const percent = isBracketed && !isPercent ? value * 100 : value;
  return (
    !Number.isFinite(percent) ||
    !OPACITY_LADDER_STOPS.has(Math.round(percent * 1000) / 1000) ||
    isBracketed
  );
}

type TemplatePartNode = ts.TemplateHead | ts.TemplateMiddle | ts.TemplateTail;

function completeTemplateTokens(part: TemplatePartNode): string[] {
  const tokens = classTokens(part.text);
  if (!ts.isTemplateHead(part) && !LEADING_WHITESPACE_PATTERN.test(part.text)) {
    tokens.shift();
  }
  if (
    !ts.isTemplateTail(part) &&
    !TRAILING_WHITESPACE_PATTERN.test(part.text)
  ) {
    tokens.pop();
  }
  return tokens;
}

// Product sizes 11-16px all have a named step (text-2xs, xs, sm, md, base), so
// an arbitrary value in that band is either a token in disguise or an
// off-scale size such as 13px. Campaign display sizes above it stay legal.
const MIN_TOKENIZED_TEXT_PX = 11;
const MAX_TOKENIZED_TEXT_PX = 16;

export function isOffScaleTextSizeToken(token: string): boolean {
  const match = ARBITRARY_TEXT_SIZE_PATTERN.exec(baseClassToken(token));
  if (!match) {
    return false;
  }
  const px = match[2] === 'rem' ? Number(match[1]) * 16 : Number(match[1]);
  return px >= MIN_TOKENIZED_TEXT_PX && px <= MAX_TOKENIZED_TEXT_PX;
}

// One focus treatment (`focusRingClassName` / `focusRingInsetClassName` in
// packages/ui/src/primitives/focus-ring.ts). A ring keyed on `focus:` shows on
// every mouse click, and any other ring width, colour or offset is a fork.
const FOCUS_RING_CONTRACT_TOKENS = new Set([
  'ring-0',
  'ring-2',
  'ring-inset',
  'ring-offset-0',
  'ring-offset-2',
  'ring-offset-background',
  'ring-ring',
]);
const FOCUS_RING_TOKEN_PATTERN =
  /^(?:.*:)?focus(-visible)?:!?((?:ring|outline)(?:-[^!]+)?)!?$/u;
// `outline-none` drops the outline even in forced-colors mode, where the ring's
// box-shadow is not painted, so a `focus-visible:` suppressor must be
// `outline-hidden`. Plain `focus:outline-none` stays allowed.
const FOCUS_OUTLINE_SUPPRESSOR = 'outline-hidden';
const FOCUS_OUTLINE_NONE = 'outline-none';

export function isOffContractFocusRingToken(token: string): boolean {
  const match = FOCUS_RING_TOKEN_PATTERN.exec(
    token.replace(LEADING_BANG_PATTERN, ''),
  );
  if (!match) {
    return false;
  }
  const [, visible, utility] = match;
  if (utility === FOCUS_OUTLINE_SUPPRESSOR) {
    return false;
  }
  if (utility === FOCUS_OUTLINE_NONE) {
    // An important `focus:outline-none` overrides `focus-visible:outline-hidden`.
    return Boolean(visible) || token.includes('!');
  }
  if (utility.startsWith('outline')) {
    return true;
  }
  return !visible || !FOCUS_RING_CONTRACT_TOKENS.has(utility);
}

// A text-entry field marks focus by lifting its border (`fieldFocusClassName` in
// packages/ui/src/primitives/field-control.ts), never with a ring or an offset.
// `ring-0` and `ring-offset-0` stay allowed: they remove a ring a base class
// brings in.
const FIELD_FOCUS_RING_PATTERN =
  /^(?:.*:)?(?:focus|focus-visible|focus-within):!?(ring(?:-[^!]+)?)!?$/u;
const FIELD_FOCUS_RING_RESETS = new Set(['ring-0', 'ring-offset-0']);
const FIELD_ELEMENT_NAMES = new Set([
  'formsearchbar',
  'input',
  'searchbar',
  'textarea',
]);
const NON_TEXT_INPUT_TYPES = new Set(['checkbox', 'radio', 'range']);
const FIELD_CLASS_ATTRIBUTES = new Set(['className', 'inputClassName']);

export function isFieldFocusRingToken(token: string): boolean {
  const match = FIELD_FOCUS_RING_PATTERN.exec(
    token.replace(LEADING_BANG_PATTERN, ''),
  );
  return Boolean(match) && !FIELD_FOCUS_RING_RESETS.has(match?.[1] ?? '');
}

function isTextFieldElement(node: ts.JsxOpeningLikeElement): boolean {
  const tagName = node.tagName.getText();
  const componentName = (tagName.split('.').at(-1) ?? tagName).toLowerCase();
  if (!FIELD_ELEMENT_NAMES.has(componentName)) {
    return false;
  }
  return !node.attributes.properties.some(
    (attribute) =>
      ts.isJsxAttribute(attribute) &&
      attribute.name.getText() === 'type' &&
      attribute.initializer !== undefined &&
      ts.isStringLiteral(attribute.initializer) &&
      NON_TEXT_INPUT_TYPES.has(attribute.initializer.text),
  );
}

const HEAVY_WEIGHT_PATTERN = /^font-(?:bold|extrabold|black)$/u;
const POSITIVE_TRACKING_PATTERN =
  /^tracking-(?:wide|wider|widest|\[\+?\d*\.?\d+(?:em|px|rem)\])$/u;

function isHeavyWeightToken(token: string): boolean {
  return HEAVY_WEIGHT_PATTERN.test(baseClassToken(token));
}

function isOffTokenTrackingToken(token: string): boolean {
  return POSITIVE_TRACKING_PATTERN.test(baseClassToken(token));
}

/**
 * Negative tracking goes through the two tokens only: `tracking-tight` (the
 * -0.02em floor) and `tracking-normal` (-0.011em). Any arbitrary
 * `tracking-[-…em]` is flagged, inside the floor or past it.
 */
function isTightTrackingToken(token: string): boolean {
  const base = baseClassToken(token);
  return base === 'tracking-tighter' || ARBITRARY_TRACKING_PATTERN.test(base);
}

function isControlElement(node: ts.JsxOpeningLikeElement): boolean {
  const tagName = node.tagName.getText();
  const componentName = tagName.split('.').at(-1) ?? tagName;
  if (
    NATIVE_CONTROL_NAMES.has(componentName) ||
    CONTROL_COMPONENT_NAME_PATTERN.test(componentName)
  ) {
    return true;
  }

  return node.attributes.properties.some(
    (attribute) =>
      ts.isJsxAttribute(attribute) &&
      attribute.name.getText() === 'role' &&
      attribute.initializer &&
      ts.isStringLiteral(attribute.initializer) &&
      attribute.initializer.text === 'button',
  );
}

function literalNodesWithin(node: ts.Node): ts.StringLiteralLike[] {
  const literals: ts.StringLiteralLike[] = [];
  const visit = (child: ts.Node): void => {
    if (
      ts.isStringLiteralLike(child) ||
      ts.isNoSubstitutionTemplateLiteral(child)
    ) {
      literals.push(child);
      return;
    }
    ts.forEachChild(child, visit);
  };
  visit(node);
  return literals;
}

function sourceLine(sourceText: string, line: number): string {
  return sourceText.split('\n')[line - 1]?.trim() ?? '';
}

function isControlScaleLiteral(
  literal: ts.StringLiteralLike,
  file: string,
): boolean {
  if (!CONTROL_SOURCE_FILE_PATTERN.test(file)) {
    return false;
  }

  let current: ts.Node | undefined = literal.parent;
  while (current && !ts.isSourceFile(current)) {
    if (
      ts.isVariableDeclaration(current) &&
      CONTROL_SCALE_NAME_PATTERN.test(current.name.getText())
    ) {
      return true;
    }
    if (
      ts.isPropertyAssignment(current) &&
      CONTROL_SCALE_KEY_PATTERN.test(current.name.getText())
    ) {
      return true;
    }
    current = current.parent;
  }

  return false;
}

export function findPackageUiGuardFindings(
  sourceText: string,
  file = 'packages/ui/src/fixture.tsx',
): DesignSystemFinding[] {
  const sourceFile = parseSourceFile(
    file,
    sourceText,
    true,
    scriptKindFor(file),
  );
  const findings: DesignSystemFinding[] = [];
  const findingKeys = new Set<string>();
  const isUiPackageFile = file.startsWith('packages/ui/');
  const iconNames = lucideIconNames(sourceFile);

  const addFinding = (
    literal: ts.StringLiteralLike | TemplatePartNode,
    kind: DesignSystemFindingKind,
    token: string,
  ): void => {
    const line =
      sourceFile.getLineAndCharacterOfPosition(literal.getStart(sourceFile))
        .line + 1;
    const key = `${literal.pos}:${kind}:${token}`;
    if (findingKeys.has(key)) {
      return;
    }
    findingKeys.add(key);
    findings.push({
      file,
      kind,
      line,
      source: sourceLine(sourceText, line),
      token,
    });
  };

  const scanLiterals = (
    literals: readonly ts.StringLiteralLike[],
    scanControlHeight: boolean,
  ): void => {
    for (const literal of literals) {
      for (const token of classTokens(literal.text)) {
        if (
          isUiPackageFile &&
          scanControlHeight &&
          CONTROL_HEIGHT_TOKENS.has(baseClassToken(token))
        ) {
          addFinding(literal, 'undersized-control-height', token);
        }
        if (isSubElevenArbitraryTextToken(token)) {
          addFinding(literal, 'sub-11-text', token);
        }
        if (isTightTrackingToken(token)) {
          addFinding(literal, 'tight-tracking', token);
        }
        if (isHeavyWeightToken(token)) {
          addFinding(literal, 'heavy-weight', token);
        }
        if (isOffTokenTrackingToken(token)) {
          addFinding(literal, 'off-token-tracking', token);
        }
        if (isOffScaleTextSizeToken(token)) {
          addFinding(literal, 'off-scale-text-size', token);
        }
        if (isOffLadderOpacityToken(token)) {
          addFinding(literal, 'off-ladder-opacity', token);
        }
        if (isOffContractFocusRingToken(token)) {
          addFinding(literal, 'off-contract-focus-ring', token);
        }
      }
    }
  };

  const scanFieldFocus = (root: ts.Node): void => {
    const walk = (child: ts.Node): void => {
      if (
        ts.isStringLiteralLike(child) ||
        ts.isNoSubstitutionTemplateLiteral(child)
      ) {
        for (const token of classTokens(child.text)) {
          if (isFieldFocusRingToken(token)) {
            addFinding(child, 'field-focus-ring', token);
          }
        }
        return;
      }
      if (
        ts.isTemplateHead(child) ||
        ts.isTemplateMiddle(child) ||
        ts.isTemplateTail(child)
      ) {
        for (const token of completeTemplateTokens(child)) {
          if (isFieldFocusRingToken(token)) {
            addFinding(child, 'field-focus-ring', token);
          }
        }
        return;
      }
      ts.forEachChild(child, walk);
    };
    walk(root);
  };

  const visit = (node: ts.Node): void => {
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      const className = node.attributes.properties.find(
        (attribute): attribute is ts.JsxAttribute =>
          ts.isJsxAttribute(attribute) &&
          attribute.name.getText() === 'className',
      );
      if (isTextFieldElement(node)) {
        for (const attribute of node.attributes.properties) {
          if (
            ts.isJsxAttribute(attribute) &&
            attribute.initializer &&
            FIELD_CLASS_ATTRIBUTES.has(attribute.name.getText())
          ) {
            scanFieldFocus(attribute.initializer);
          }
        }
      }
      if (className?.initializer) {
        const literals = literalNodesWithin(className.initializer);
        scanLiterals(literals, isControlElement(node));
        if (iconNames.has(node.tagName.getText(sourceFile))) {
          for (const literal of literals) {
            for (const token of classTokens(literal.text)) {
              if (OFF_SCALE_ICON_SIZE_TOKENS.has(baseClassToken(token))) {
                addFinding(literal, 'off-scale-icon-size', token);
              }
            }
          }
        }
      }
    } else if (
      ts.isStringLiteralLike(node) ||
      ts.isNoSubstitutionTemplateLiteral(node)
    ) {
      scanLiterals([node], isControlScaleLiteral(node, file));
    } else if (
      ts.isTemplateHead(node) ||
      ts.isTemplateMiddle(node) ||
      ts.isTemplateTail(node)
    ) {
      for (const token of completeTemplateTokens(node)) {
        if (isOffLadderOpacityToken(token)) {
          addFinding(node, 'off-ladder-opacity', token);
        }
        if (isOffContractFocusRingToken(token)) {
          addFinding(node, 'off-contract-focus-ring', token);
        }
      }
    }

    ts.forEachChild(node, visit);
  };

  visit(sourceFile);
  return findings.sort(
    (left, right) =>
      left.line - right.line ||
      left.kind.localeCompare(right.kind) ||
      left.token.localeCompare(right.token),
  );
}

const TYPE_SCALE_GUARD_ROOTS = [
  'apps/extension',
  'apps/marketing',
  'apps/web',
  'packages',
];

function findPackageUiGuardFindingsInRepo(): DesignSystemFinding[] {
  const files = TYPE_SCALE_GUARD_ROOTS.flatMap((root) =>
    collectFiles(path.join(rootDir, root), PACKAGE_UI_EXTENSIONS),
  );
  const findings: DesignSystemFinding[] = [];

  for (const filePath of files) {
    const relativePath = path.relative(rootDir, filePath);
    if (isExcludedSourceFile(relativePath)) {
      continue;
    }
    findings.push(
      ...findPackageUiGuardFindings(
        readFileSync(filePath, 'utf8'),
        relativePath,
      ),
    );
  }

  return findings;
}

export function buildDesignSystemBaseline(
  findings: readonly DesignSystemFinding[],
): DesignSystemBaseline {
  const files: DesignSystemBaseline['files'] = {};

  for (const finding of findings) {
    const counts = files[finding.file] ?? {};
    counts[finding.kind] = (counts[finding.kind] ?? 0) + 1;
    files[finding.file] = counts;
  }

  return {
    version: DESIGN_SYSTEM_BASELINE_VERSION,
    files: Object.fromEntries(
      Object.entries(files)
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([file, counts]) => [
          file,
          Object.fromEntries(
            DESIGN_SYSTEM_FINDING_KINDS.filter(
              (kind) => (counts[kind] ?? 0) > 0,
            ).map((kind) => [kind, counts[kind]]),
          ),
        ]),
    ),
  };
}

function totalDesignSystemFindings(baseline: DesignSystemBaseline): number {
  return Object.values(baseline.files).reduce(
    (total, counts) =>
      total +
      Object.values(counts).reduce(
        (fileTotal, count) => fileTotal + (count ?? 0),
        0,
      ),
    0,
  );
}

export function diffDesignSystemBaseline(
  baseline: DesignSystemBaseline,
  actual: DesignSystemBaseline,
): DesignSystemBaselineDiff {
  const regressions: DesignSystemBaselineDrift[] = [];
  const stale: DesignSystemBaselineDrift[] = [];
  const files = [
    ...new Set([...Object.keys(baseline.files), ...Object.keys(actual.files)]),
  ].sort((left, right) => left.localeCompare(right));

  for (const file of files) {
    for (const kind of DESIGN_SYSTEM_FINDING_KINDS) {
      const baselineCount = baseline.files[file]?.[kind] ?? 0;
      const actualCount = actual.files[file]?.[kind] ?? 0;
      if (actualCount > baselineCount) {
        regressions.push({
          actual: actualCount,
          baseline: baselineCount,
          file,
          kind,
        });
      } else if (actualCount < baselineCount) {
        stale.push({
          actual: actualCount,
          baseline: baselineCount,
          file,
          kind,
        });
      }
    }
  }

  return { regressions, stale };
}

export function assertLowerOnlyDesignSystemBaselineUpdate(
  baseline: DesignSystemBaseline,
  actual: DesignSystemBaseline,
): void {
  const { regressions } = diffDesignSystemBaseline(baseline, actual);
  if (regressions.length > 0) {
    const details = regressions
      .map(
        (entry) =>
          `${entry.file} ${entry.kind} (${entry.baseline} -> ${entry.actual})`,
      )
      .join(', ');
    throw new Error(
      `Refusing to update design-system baseline: per-file count grew in ${details}.`,
    );
  }

  const baselineTotal = totalDesignSystemFindings(baseline);
  const actualTotal = totalDesignSystemFindings(actual);
  if (actualTotal >= baselineTotal) {
    throw new Error(
      `Refusing to update design-system baseline: total must decrease (${baselineTotal} -> ${actualTotal}).`,
    );
  }
}

function parseDesignSystemBaseline(raw: string): DesignSystemBaseline {
  const parsed: unknown = JSON.parse(raw);
  if (
    !parsed ||
    typeof parsed !== 'object' ||
    !('version' in parsed) ||
    parsed.version !== DESIGN_SYSTEM_BASELINE_VERSION ||
    !('files' in parsed) ||
    !parsed.files ||
    typeof parsed.files !== 'object' ||
    Array.isArray(parsed.files)
  ) {
    throw new Error(
      `Invalid design-system baseline. Expected version ${DESIGN_SYSTEM_BASELINE_VERSION}.`,
    );
  }

  for (const [file, rawCounts] of Object.entries(parsed.files)) {
    if (!file || !rawCounts || typeof rawCounts !== 'object') {
      throw new Error(`Invalid design-system baseline entry for ${file}.`);
    }
    for (const [kind, count] of Object.entries(rawCounts)) {
      if (
        !DESIGN_SYSTEM_FINDING_KINDS.includes(
          kind as DesignSystemFindingKind,
        ) ||
        !Number.isInteger(count) ||
        Number(count) <= 0
      ) {
        throw new Error(
          `Invalid design-system baseline count for ${file} ${kind}.`,
        );
      }
    }
  }

  return parsed as DesignSystemBaseline;
}

export function serializeDesignSystemBaseline(
  baseline: DesignSystemBaseline,
): string {
  return `${JSON.stringify(baseline, null, 2)}\n`;
}

export function scanDesignSystemFindings(): DesignSystemFinding[] {
  return [
    ...findAppChromeRawColorFindings(),
    ...findPaletteColorFindings(),
    ...findPackageUiGuardFindingsInRepo(),
  ];
}

function readDesignSystemBaseline(): DesignSystemBaseline {
  return parseDesignSystemBaseline(
    readFileSync(DESIGN_SYSTEM_BASELINE_PATH, 'utf8'),
  );
}

export function formatDesignSystemRegressions(
  findings: readonly DesignSystemFinding[],
): string {
  return findings
    .map((finding) => {
      const remedy =
        finding.kind === 'palette-color'
          ? 'use a status token (success/warning/destructive/info), a platform token (*-platform-*), a categorical token (*-categorical-*) or the neutral ladder; no dark: overrides'
          : finding.kind === 'raw-chrome-color'
            ? `use a semantic foreground/background token, or mark genuine content color with ${APP_CHROME_COLOR_ALLOW_MARKER} -- <reason>`
            : finding.kind === 'undersized-control-height'
              ? 'use h-control-sm (the 32px minimum control-scale token)'
              : finding.kind === 'heavy-weight'
                ? 'use font-semibold (600), the heaviest weight DESIGN.md allows'
                : finding.kind === 'off-token-tracking'
                  ? 'use tracking-label (0.18em), the only positive tracking DESIGN.md allows'
                  : finding.kind === 'tight-tracking'
                    ? 'use tracking-tight (-0.02em, the floor) or tracking-normal (-0.011em); no arbitrary negative tracking'
                    : finding.kind === 'off-scale-icon-size'
                      ? 'use an icon step: size-3.5 (14px), size-4 (16px) or size-5 (20px)'
                      : finding.kind === 'off-ladder-opacity'
                        ? 'use an opacity stop from the ladder: /5 /10 /20 /40 /50 /60 /70 /80 /90 (or /0, /100)'
                        : finding.kind === 'field-focus-ring'
                          ? 'a text field marks focus with its border, not a ring: drop the ring classes and keep fieldFocusClassName (focus-visible:border-foreground/50)'
                          : finding.kind === 'off-contract-focus-ring'
                            ? 'use focusRingClassName or focusRingInsetClassName from @ui/primitives/focus-ring (focus-visible:outline-hidden ring-2 ring-ring ring-offset-2 ring-offset-background)'
                            : finding.kind === 'off-scale-text-size'
                              ? 'use the named step: text-2xs (11px), text-xs (12px), text-sm (14px), text-md (15px) or text-base (16px)'
                              : 'use text-2xs (the 11px typography floor) or a larger semantic text token';
      return `${finding.file}:${finding.line}: ${finding.token} — ${remedy}\n  ${finding.source}`;
    })
    .join('\n');
}

function checkDesignLint(failures: string[]): void {
  try {
    execFileSync('bunx', ['@google/design.md', 'lint', 'DESIGN.md'], {
      cwd: rootDir,
      stdio: 'pipe',
    });
  } catch (error) {
    const output =
      error instanceof Error && 'stdout' in error
        ? String((error as { stdout?: Buffer }).stdout ?? '')
        : '';
    failures.push(`DESIGN.md lint failed.${output ? `\n${output}` : ''}`);
  }
}

function checkDesignEvalSeed(failures: string[]): void {
  try {
    const scenarioFailures = validateDesignEvalScenario(
      loadDesignEvalScenario(),
    );
    if (scenarioFailures.length > 0) {
      failures.push(
        `Design evaluation seed is invalid:\n${scenarioFailures.join('\n')}`,
      );
    }
  } catch (error) {
    failures.push(
      `Design evaluation seed could not be read: ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
  }
}

function checkWebTokenDrift(failures: string[]): void {
  const webTokens = readRepoFile('packages/ui/web-tokens.css');

  for (const themeTokens of Object.values(semanticColorTokens)) {
    for (const [tokenName, value] of Object.entries(themeTokens)) {
      assertContains(
        webTokens,
        `--${cssName(tokenName)}: ${value.hsl};`,
        failures,
        'packages/ui/web-tokens.css',
      );
    }
  }

  for (const [tokenName, value] of Object.entries(typographyTokens)) {
    assertContains(
      webTokens,
      `--${cssName(tokenName)}: ${value};`,
      failures,
      'packages/ui/web-tokens.css',
    );
  }

  for (const [tokenName, value] of Object.entries(spacingTokens)) {
    assertContains(
      webTokens,
      `--space-${tokenName}: ${value};`,
      failures,
      'packages/ui/web-tokens.css',
    );
  }

  for (const [tokenName, value] of Object.entries(radiusTokens)) {
    assertContains(
      webTokens,
      `--radius-${cssName(tokenName)}: ${value};`,
      failures,
      'packages/ui/web-tokens.css',
    );
  }

  for (const [tokenName, value] of Object.entries(motionTokens)) {
    assertContains(
      webTokens,
      `--motion-${cssName(tokenName)}: ${value};`,
      failures,
      'packages/ui/web-tokens.css',
    );
  }

  for (const [tokenName, value] of Object.entries(sizingTokens)) {
    assertContains(
      webTokens,
      `--${cssName(tokenName)}: ${value};`,
      failures,
      'packages/ui/web-tokens.css',
    );
  }

  for (const [tokenName, value] of Object.entries(focusTokens)) {
    assertContains(
      webTokens,
      `--${cssName(tokenName)}: ${value};`,
      failures,
      'packages/ui/web-tokens.css',
    );
  }

  // The neutral ladder, its translucent twin, the two-step canvas, and the
  // elevation stack are all per-theme, so every step is asserted once per theme.
  for (const theme of ['dark', 'light'] as const) {
    for (const [hue, value] of Object.entries(categoricalColorTokens[theme])) {
      assertContains(
        webTokens,
        `--categorical-${hue}: ${value.hsl};`,
        failures,
        'packages/ui/web-tokens.css',
      );
    }

    for (const [step, value] of Object.entries(neutralScale[theme])) {
      assertContains(
        webTokens,
        `--gray-${step}: ${value.hsl};`,
        failures,
        'packages/ui/web-tokens.css',
      );
    }

    for (const [step, value] of Object.entries(neutralAlphaScale[theme])) {
      assertContains(
        webTokens,
        `--gray-alpha-${step}: ${value};`,
        failures,
        'packages/ui/web-tokens.css',
      );
    }

    for (const [tokenName, value] of Object.entries(elevationTokens[theme])) {
      assertContains(
        webTokens,
        `--${cssName(tokenName)}: ${value};`,
        failures,
        'packages/ui/web-tokens.css',
      );
    }
  }
}

export function checkPlatformCoverage(failures: string[]): void {
  const design = readRepoFile('DESIGN.md');
  const tailwindConfig = readRepoFile(
    'packages/next-config/tailwind.config.base.ts',
  );
  const shadcnTheme = readRepoFile('packages/styles/shadcn-theme.css');
  const globalStyles = readRepoFile('packages/styles/globals.css');

  for (const [platformId, platform] of Object.entries(PLATFORM_COLORS)) {
    const hex = platform.base.toUpperCase();
    const lowerHex = hex.toLowerCase();

    assertContains(design, `${platformId}: "${hex}"`, failures, 'DESIGN.md');
    assertContains(
      design,
      `platform-${platformId}:`,
      failures,
      'DESIGN.md components',
    );
    assertContains(
      tailwindConfig,
      `${platformId}: '${hex}'`,
      failures,
      'packages/next-config/tailwind.config.base.ts',
    );
    assertContains(
      shadcnTheme,
      `--platform-${platformId}: ${lowerHex};`,
      failures,
      'packages/styles/shadcn-theme.css',
    );
    assertContains(
      globalStyles,
      `--color-platform-${platformId}: var(--platform-${platformId});`,
      failures,
      'packages/styles/globals.css',
    );
  }
}

function checkMobileHardcodedColors(failures: string[]): void {
  const mobileRoot = path.join(rootDir, 'apps/mobile');
  const files = collectFiles(mobileRoot, new Set(['.ts', '.tsx']));

  const findings: string[] = [];

  for (const filePath of files) {
    const relativePath = path.relative(rootDir, filePath);

    if (
      relativePath.endsWith('.test.tsx') ||
      relativePath.endsWith('.test.ts')
    ) {
      continue;
    }

    const content = readFileSync(filePath, 'utf8');
    const lines = content.split('\n');

    lines.forEach((line, index) => {
      if (HARDCODED_COLOR_PATTERN.test(line)) {
        findings.push(`${relativePath}:${index + 1}: ${line.trim()}`);
      }
    });
  }

  if (findings.length > 0) {
    failures.push(
      `Mobile screens must use nativeTokenMap via @/constants instead of hardcoded colors:\n${findings.join(
        '\n',
      )}`,
    );
  }
}

function checkDesignSystemDebt(failures: string[]): void {
  const findings = scanDesignSystemFindings();
  const actual = buildDesignSystemBaseline(findings);
  const baseline = readDesignSystemBaseline();

  if (process.argv.includes('--update-baseline')) {
    try {
      assertLowerOnlyDesignSystemBaselineUpdate(baseline, actual);
    } catch (error) {
      failures.push(error instanceof Error ? error.message : String(error));
      return;
    }

    const before = totalDesignSystemFindings(baseline);
    const after = totalDesignSystemFindings(actual);
    writeFileSync(
      DESIGN_SYSTEM_BASELINE_PATH,
      serializeDesignSystemBaseline(actual),
      'utf8',
    );
    console.log(`Updated design-system baseline: ${before} -> ${after}.`);
    return;
  }

  const diff = diffDesignSystemBaseline(baseline, actual);
  if (diff.regressions.length > 0) {
    const regressedKeys = new Set(
      diff.regressions.map((entry) => `${entry.file}:${entry.kind}`),
    );
    const offendingFindings = findings.filter((finding) =>
      regressedKeys.has(`${finding.file}:${finding.kind}`),
    );
    failures.push(
      'Design-system debt grew above its shrink-only baseline:\n' +
        formatDesignSystemRegressions(offendingFindings),
    );
  }

  if (diff.stale.length > 0) {
    failures.push(
      'The design-system baseline is stale. Keep the cleanup by running ' +
        '`bun run check:design-system --update-baseline` in this PR:\n' +
        diff.stale
          .map(
            (entry) =>
              `${entry.file} ${entry.kind}: baseline ${entry.baseline}, actual ${entry.actual}`,
          )
          .join('\n'),
    );
  }
}

export function main(): void {
  const failures: string[] = [];

  checkDesignLint(failures);
  checkDesignEvalSeed(failures);
  checkWebTokenDrift(failures);
  checkPlatformCoverage(failures);
  checkMobileHardcodedColors(failures);
  checkDesignSystemDebt(failures);

  if (failures.length > 0) {
    console.error(failures.join('\n\n'));
    process.exit(1);
  }

  console.log('Design system check passed.');
}

if (import.meta.main) {
  main();
}
