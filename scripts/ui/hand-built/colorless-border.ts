/**
 * Colorless borders: a line drawn with no color class.
 *
 * Tailwind v4 draws `border`, `divide-*`, `ring` and `outline` in
 * `currentColor` when no color class is set, which is the text color: white
 * in dark mode. This repo sets no global border, ring or outline color, so
 * every width class needs a color token next to it (`border-border`,
 * `divide-border`, `ring-ring`, a tinted `border-primary/20` …).
 *
 * The guard reads every way a class string can turn out, not the merged set
 * of tokens: `cn('border', isActive && 'border-primary')` is flagged because
 * its resting state has no color, and so is `hover:border` with only
 * `hover:` colors missing, or `border-l` next to a `border-t-*` color. A
 * color only counts when its variants are a subset of the width's variants
 * (`border-border` colors `md:border-l`, `dark:border-white/10` does not
 * color `border`) and, for borders, when it covers the width's sides.
 *
 * Checked: every `className`, `class` and `*ClassName` attribute, each value
 * of a `classNames={{ … }}` object, and outside JSX (in `.ts` too) every
 * `cva` definition, class helper call (`cn`, `clsx` …) and class-named
 * constant or property that no JSX attribute in the file already read.
 *
 * A color counts when it comes from:
 *  - a color class of the same family;
 *  - a CSS class from `packages/styles` that sets the color itself
 *    (`gen-shell-control`, `gen-glass`, `outline-media` …);
 *  - an expression named for a color (`getStatusBorderColor(x)`,
 *    `TONE_CLASSES[tone]`, `accentClass`), which the guard cannot read;
 *  - an inline `style` setting `borderColor`, `outlineColor` or
 *    `--tw-ring-color` (on `className` only).
 *
 * There is no baseline. Escape hatch, on the line of (or above) the element,
 * attribute or expression:
 *   // ui-guard-allow:colorless-border -- <reason>
 */

import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import {
  parseSourceFile,
  scriptKindFor,
} from '../../architecture/parse-source-file';
import {
  CLASS_HELPERS,
  ClassEvaluator,
  ClassScope,
  isCvaCall,
  tokensOf,
  unwrap,
} from './class-outcomes';
import {
  type HandBuiltFinding,
  type HandBuiltSource,
  isAllowed,
  isIgnoredPath,
  lineOf,
} from './core';

export const COLORLESS_BORDER_RULE = 'colorless-border';

type Family = 'border' | 'divide' | 'ring' | 'inset-ring' | 'outline';
type Side = 't' | 'r' | 'b' | 'l';

interface ClassFact {
  family: Family;
  isWidth: boolean;
  sides: ReadonlySet<Side>;
  token: string;
  variants: readonly string[];
}

/** Families a CSS class from packages/styles colors by itself. */
export type SelfColoredClasses = ReadonlyMap<string, ReadonlySet<Family>>;

const FAMILIES: readonly Family[] = [
  'border',
  'divide',
  'ring',
  'inset-ring',
  'outline',
];
const ALL_SIDES: ReadonlySet<Side> = new Set<Side>(['t', 'r', 'b', 'l']);
const SIDES: Record<string, ReadonlySet<Side>> = {
  b: new Set<Side>(['b']),
  e: new Set<Side>(['r']),
  l: new Set<Side>(['l']),
  r: new Set<Side>(['r']),
  s: new Set<Side>(['l']),
  t: new Set<Side>(['t']),
  x: new Set<Side>(['l', 'r']),
  y: new Set<Side>(['t', 'b']),
};

const SCANNED_EXTENSION = /\.(ts|tsx|jsx)$/;
const GENERATED_PATH = /(^|\/)generated\//;
const RELEVANT_TEXT = /border|divide|ring|outline/;
const PLACEHOLDER = /«[^»]*»/g;
const PLACEHOLDER_MARK = '§';

const CLASS_SLOT = /^(class|className|[a-zA-Z]+ClassName)$/;
const CLASS_NAMED =
  /(^class$|^classes$|ClassName$|Class$|Classes$|_CLASS$|_CLASSES$|_CLASSNAME$|Styles?$)/;
const STYLE_SLOT = new Set(['class', 'className']);

const BORDER_TOKEN = /^border(?:-([trblxyse]))?(?:-(.+))?$/;
const DIVIDE_WIDTH = /^divide-[xy](?:-(.+))?$/;
const NON_COLOR_STYLE = /^(solid|dashed|dotted|double|hidden|none)$/;
const BORDER_NON_COLOR =
  /^(solid|dashed|dotted|double|hidden|none|collapse|separate|spacing(-.*)?)$/;
const WIDTH_NUMBER = /^(\d+|px)$/;
const ZERO = /^0$/;
const ARBITRARY = /^\[(.+)\]$/;
const CSS_VARIABLE = /^\((.+)\)$/;
const ARBITRARY_LENGTH =
  /^(length:.*|-?[\d.]+(px|rem|em|%)?|thin|medium|thick)$/;
const ARBITRARY_PROPERTY =
  /^\[(border(?:-[a-z]+)*-color|--tw-ring-color|--tw-inset-ring-color|outline-color):/;
const LEADING_MARKS = /^[!-]+/;
const EMPTY = /^$/;
const RING_NON_COLOR = /^(inset|offset(-.*)?)$/;
const OUTLINE_NON_COLOR =
  /^(none|hidden|solid|dashed|dotted|double|offset(-.*)?)$/;
const PLACEHOLDER_BRACES = /^«|»$/g;
const WHITESPACE_RUN = /\s+/g;
const CSS_COMMENT = /\/\*[\s\S]*?\*\//g;
const TRAILING_IMPORTANT = /!$/;

const STYLE_KEY_FAMILY: readonly [RegExp, Family][] = [
  [
    /^border(Top|Right|Bottom|Left|Inline|Block|InlineStart|InlineEnd|BlockStart|BlockEnd)?(Color)?$/,
    'border',
  ],
  [/^--tw-ring-color$/, 'ring'],
  [/^--tw-inset-ring-color$/, 'inset-ring'],
  [/^outline(Color)?$/, 'outline'],
];
const STYLE_TEXT_COLOR = /border|colou?r|ring|outline/i;

const NAME_SUFFIX_WORDS = new Set([
  'class',
  'classes',
  'classname',
  'name',
  'style',
  'styles',
  'map',
  'token',
  'tokens',
  'value',
  'values',
  'key',
]);
const COLOR_NAME_WORDS = new Set([
  'border',
  'borders',
  'tone',
  'tones',
  'color',
  'colors',
  'colour',
  'colours',
  'ring',
  'outline',
  'palette',
  'accent',
]);
const BRACKET_GROUP = /\([^()]*\)|\[[^[\]]*\]/g;
const MEMBER_SEPARATOR = /\??\./;
const CAMEL_BOUNDARY = /([a-z0-9])([A-Z])/g;
const WORD_SEPARATOR = /[\s_-]+/;

/** `md:hover:border-t!` → variants `hover`, `md` and utility `border-t`. */
function splitToken(token: string): { utility: string; variants: string[] } {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let index = 0; index < token.length; index++) {
    const character = token[index];
    if (character === '[' || character === '(') {
      depth++;
    } else if (character === ']' || character === ')') {
      depth--;
    } else if (character === ':' && depth === 0) {
      parts.push(token.slice(start, index));
      start = index + 1;
    }
  }
  const utility = token
    .slice(start)
    .replace(LEADING_MARKS, '')
    .replace(TRAILING_IMPORTANT, '');
  return { utility, variants: parts.sort() };
}

/** Whether a placeholder (`«getStatusBorderColor(x)»`) is named for a color. */
export function isColorName(placeholder: string): boolean {
  let text = placeholder.replace(PLACEHOLDER_BRACES, '');
  let previous = '';
  while (previous !== text) {
    previous = text;
    text = text.replace(BRACKET_GROUP, '');
  }
  const name = text.split(MEMBER_SEPARATOR).filter(Boolean).at(-1) ?? '';
  const words = name
    .replace(CAMEL_BOUNDARY, '$1 $2')
    .split(WORD_SEPARATOR)
    .map((word) => word.toLowerCase())
    .filter(Boolean);
  while (words.length > 0 && NAME_SUFFIX_WORDS.has(words.at(-1) ?? '')) {
    words.pop();
  }
  return COLOR_NAME_WORDS.has(words.at(-1) ?? '');
}

type Classified = {
  family: Family;
  isWidth: boolean;
  sides: ReadonlySet<Side>;
};

function arbitraryKind(rest: string): 'width' | 'color' | null {
  const arbitrary = ARBITRARY.exec(rest) ?? CSS_VARIABLE.exec(rest);
  if (!arbitrary) {
    return null;
  }
  return ARBITRARY_LENGTH.test(arbitrary[1] ?? '') ? 'width' : 'color';
}

/** A width or color for a ring-like family (`ring`, `inset-ring`, `outline`). */
function classifyLine(
  utility: string,
  family: Family,
  ignored: RegExp,
): Classified | null {
  if (utility === family) {
    return { family, isWidth: true, sides: ALL_SIDES };
  }
  const rest = utility.slice(family.length + 1);
  if (ignored.test(rest) || ZERO.test(rest)) {
    return null;
  }
  const kind = WIDTH_NUMBER.test(rest)
    ? 'width'
    : (arbitraryKind(rest) ?? 'color');
  return { family, isWidth: kind === 'width', sides: ALL_SIDES };
}

function classify(utility: string): Classified[] {
  const property = ARBITRARY_PROPERTY.exec(utility);
  if (property) {
    const name = property[1] ?? '';
    const family: Family = name.startsWith('border')
      ? 'border'
      : name.startsWith('outline')
        ? 'outline'
        : name.includes('inset')
          ? 'inset-ring'
          : 'ring';
    return [{ family, isWidth: false, sides: ALL_SIDES }];
  }
  const border = BORDER_TOKEN.exec(utility);
  if (border) {
    const side = border[1];
    const rest = border[2];
    const sides = side ? (SIDES[side] ?? ALL_SIDES) : ALL_SIDES;
    if (rest === undefined) {
      return [{ family: 'border', isWidth: true, sides }];
    }
    if (BORDER_NON_COLOR.test(rest) || ZERO.test(rest)) {
      return [];
    }
    const kind = WIDTH_NUMBER.test(rest)
      ? 'width'
      : (arbitraryKind(rest) ?? 'color');
    return [{ family: 'border', isWidth: kind === 'width', sides }];
  }
  if (utility.startsWith('divide-')) {
    const width = DIVIDE_WIDTH.exec(utility);
    if (width) {
      const rest = width[1];
      if (rest === 'reverse' || (rest !== undefined && ZERO.test(rest))) {
        return [];
      }
      return [{ family: 'divide', isWidth: true, sides: ALL_SIDES }];
    }
    const rest = utility.slice('divide-'.length);
    return NON_COLOR_STYLE.test(rest)
      ? []
      : [{ family: 'divide', isWidth: false, sides: ALL_SIDES }];
  }
  if (utility === 'inset-ring' || utility.startsWith('inset-ring-')) {
    const line = classifyLine(utility, 'inset-ring', EMPTY);
    return line ? [line] : [];
  }
  if (utility === 'ring' || utility.startsWith('ring-')) {
    const line = classifyLine(utility, 'ring', RING_NON_COLOR);
    return line ? [line] : [];
  }
  if (utility === 'outline' || utility.startsWith('outline-')) {
    const line = classifyLine(utility, 'outline', OUTLINE_NON_COLOR);
    return line ? [line] : [];
  }
  return [];
}

function factsOf(
  outcome: string,
  selfColored: SelfColoredClasses,
): ClassFact[] {
  const facts: ClassFact[] = [];
  for (const token of tokensOf(outcome)) {
    const placeholders = token.match(PLACEHOLDER) ?? [];
    const { utility, variants } = splitToken(
      token.replace(PLACEHOLDER, PLACEHOLDER_MARK),
    );
    if (utility === PLACEHOLDER_MARK) {
      if (placeholders.some(isColorName)) {
        facts.push(
          ...FAMILIES.map((family) => ({
            family,
            isWidth: false,
            sides: ALL_SIDES,
            token,
            variants,
          })),
        );
      }
      continue;
    }
    const families = selfColored.get(utility);
    if (families) {
      for (const family of families) {
        facts.push({
          family,
          isWidth: false,
          sides: ALL_SIDES,
          token,
          variants,
        });
      }
      continue;
    }
    for (const fact of classify(utility)) {
      facts.push({ ...fact, token, variants });
    }
  }
  return facts;
}

function isColoredBy(width: ClassFact, color: ClassFact): boolean {
  return (
    color.family === width.family &&
    color.variants.every((variant) => width.variants.includes(variant)) &&
    [...width.sides].every((side) => color.sides.has(side))
  );
}

/** The width classes no color class covers in one outcome. */
export function uncoveredWidths(
  outcome: string,
  selfColored: SelfColoredClasses,
  coloredFamilies: ReadonlySet<Family> = new Set(),
): string[] {
  const facts = factsOf(outcome, selfColored);
  const colors = facts.filter((fact) => !fact.isWidth);
  return facts
    .filter(
      (fact) =>
        fact.isWidth &&
        !coloredFamilies.has(fact.family) &&
        !colors.some((color) => isColoredBy(fact, color)),
    )
    .map((fact) => fact.token);
}

/** Families an inline `style` colors (`borderColor`, `--tw-ring-color` …). */
function styleColoredFamilies(style: ts.JsxAttribute | undefined): Set<Family> {
  const families = new Set<Family>();
  const initializer = style?.initializer;
  if (!initializer || !ts.isJsxExpression(initializer)) {
    return families;
  }
  const expression = initializer.expression
    ? unwrap(initializer.expression)
    : undefined;
  if (!expression) {
    return families;
  }
  const addAll = (text: string) => {
    if (STYLE_TEXT_COLOR.test(text)) {
      for (const family of FAMILIES) {
        families.add(family);
      }
    }
  };
  if (!ts.isObjectLiteralExpression(expression)) {
    addAll(expression.getText());
    return families;
  }
  for (const property of expression.properties) {
    if (ts.isSpreadAssignment(property)) {
      addAll(property.expression.getText());
      continue;
    }
    const name =
      property.name &&
      (ts.isIdentifier(property.name) || ts.isStringLiteral(property.name))
        ? property.name.text
        : '';
    for (const [pattern, family] of STYLE_KEY_FAMILY) {
      if (pattern.test(name)) {
        families.add(family);
      }
    }
  }
  return families;
}

function firstViolation(
  outcomes: readonly string[],
  selfColored: SelfColoredClasses,
  coloredFamilies?: ReadonlySet<Family>,
): string | null {
  for (const outcome of outcomes) {
    const widths = uncoveredWidths(outcome, selfColored, coloredFamilies);
    if (widths.length > 0) {
      const shown = outcome.trim().replace(WHITESPACE_RUN, ' ');
      return `${[...new Set(widths)].join(' ')} has no color in "${shown.length > 160 ? `${shown.slice(0, 157)}...` : shown}"`;
    }
  }
  return null;
}

function nameOf(node: ts.PropertyName | ts.BindingName): string {
  return ts.isIdentifier(node) ||
    ts.isStringLiteral(node) ||
    ts.isNoSubstitutionTemplateLiteral(node)
    ? node.text
    : '';
}

export function scanColorlessBorders(
  source: HandBuiltSource,
  selfColored: SelfColoredClasses,
): HandBuiltFinding[] {
  if (!RELEVANT_TEXT.test(source.text)) {
    return [];
  }
  const { sourceFile } = source;
  const evaluator = new ClassEvaluator(new ClassScope(sourceFile));
  const findings: HandBuiltFinding[] = [];
  const report = (
    node: ts.Node,
    label: string,
    detail: string | null,
    allowNodes: readonly ts.Node[],
  ) => {
    if (
      detail &&
      ![node, ...allowNodes].some((candidate) =>
        isAllowed(source, candidate, COLORLESS_BORDER_RULE),
      )
    ) {
      findings.push({
        detail: `${label}: ${detail}`,
        file: source.file,
        line: lineOf(sourceFile, node),
        rule: COLORLESS_BORDER_RULE,
      });
    }
  };

  // JSX class attributes first: whatever they read is checked in context.
  const visitJsx = (node: ts.Node): void => {
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      const tag = node.tagName.getText();
      const attributes = node.attributes.properties.filter(ts.isJsxAttribute);
      const style = attributes.find(
        (attribute) => attribute.name.getText() === 'style',
      );
      for (const attribute of attributes) {
        const name = attribute.name.getText();
        const initializer = attribute.initializer;
        if (!initializer) {
          continue;
        }
        if (CLASS_SLOT.test(name)) {
          report(
            attribute,
            `<${tag}> ${name}`,
            firstViolation(
              evaluator.outcomes(initializer),
              selfColored,
              STYLE_SLOT.has(name) ? styleColoredFamilies(style) : undefined,
            ),
            [node],
          );
        } else if (
          name === 'classNames' &&
          ts.isJsxExpression(initializer) &&
          initializer.expression &&
          ts.isObjectLiteralExpression(unwrap(initializer.expression))
        ) {
          const slots = unwrap(
            initializer.expression,
          ) as ts.ObjectLiteralExpression;
          for (const slot of slots.properties) {
            if (ts.isPropertyAssignment(slot)) {
              report(
                slot,
                `<${tag}> classNames.${nameOf(slot.name)}`,
                firstViolation(
                  evaluator.outcomes(slot.initializer),
                  selfColored,
                ),
                [attribute, node],
              );
            }
          }
        }
      }
    }
    ts.forEachChild(node, visitJsx);
  };
  visitJsx(sourceFile);

  // Then class strings no attribute read: cva definitions, helper calls and
  // class-named constants and properties, in `.ts` files too.
  const checkUnit = (
    expression: ts.Expression,
    label: string,
    allowNodes: readonly ts.Node[],
  ): void => {
    const value = unwrap(expression);
    if (evaluator.visited.has(value)) {
      return;
    }
    if (ts.isObjectLiteralExpression(value)) {
      evaluator.visited.add(value);
      for (const property of value.properties) {
        if (ts.isPropertyAssignment(property)) {
          checkUnit(property.initializer, `${label}.${nameOf(property.name)}`, [
            property,
            ...allowNodes,
          ]);
        }
      }
      return;
    }
    if (
      ts.isArrowFunction(value) ||
      ts.isFunctionExpression(value) ||
      ts.isArrayLiteralExpression(value)
    ) {
      return;
    }
    const outcomes = isCvaCall(value)
      ? evaluator.cvaOutcomes(value, 0)
      : evaluator.outcomes(value);
    report(value, label, firstViolation(outcomes, selfColored), allowNodes);
  };
  const visitUnits = (node: ts.Node): void => {
    if (
      ts.isVariableDeclaration(node) &&
      node.initializer &&
      CLASS_NAMED.test(nameOf(node.name))
    ) {
      checkUnit(node.initializer, nameOf(node.name), [node]);
    } else if (
      ts.isPropertyAssignment(node) &&
      CLASS_NAMED.test(nameOf(node.name))
    ) {
      checkUnit(node.initializer, nameOf(node.name), [node]);
    } else if (isCvaCall(node)) {
      checkUnit(node, node.expression.getText(), []);
    } else if (
      ts.isCallExpression(node) &&
      ts.isIdentifier(node.expression) &&
      CLASS_HELPERS.has(node.expression.text)
    ) {
      checkUnit(node, `${node.expression.text}()`, []);
    }
    ts.forEachChild(node, visitUnits);
  };
  visitUnits(sourceFile);

  return findings.sort((a, b) => a.line - b.line);
}

const CSS_RULE = /(@utility\s+[\w-]+|[^{}]+)\{([^{}]*)\}/g;
const CSS_CLASS_SELECTOR = /^\.([\w-]+)$/;
const CSS_UTILITY = /^@utility\s+([\w-]+)$/;
const CSS_COLOR_VALUE =
  /(hsl|rgb|oklch|var\(|#[0-9a-f]{3}|color-mix|currentColor|transparent)/i;
const CSS_FAMILY_DECLARATION: readonly [RegExp, Family][] = [
  [
    /^border(-(top|right|bottom|left|inline|block)(-(start|end))?)?(-color)?$/,
    'border',
  ],
  [/^outline(-color)?$/, 'outline'],
  [/^--tw-ring-color$/, 'ring'],
];

/** CSS classes and `@utility`s that set a border, ring or outline color. */
export function parseSelfColoredClasses(css: string): Map<string, Set<Family>> {
  const classes = new Map<string, Set<Family>>();
  for (const match of css.matchAll(CSS_RULE)) {
    const selectors = (match[1] ?? '')
      .split(',')
      .map((selector) => selector.replace(CSS_COMMENT, '').trim());
    const families = new Set<Family>();
    for (const declaration of (match[2] ?? '').split(';')) {
      const [property = '', ...valueParts] = declaration.split(':');
      const value = valueParts.join(':');
      for (const [pattern, family] of CSS_FAMILY_DECLARATION) {
        if (pattern.test(property.trim()) && CSS_COLOR_VALUE.test(value)) {
          families.add(family);
        }
      }
    }
    if (families.size === 0) {
      continue;
    }
    for (const selector of selectors) {
      const name =
        CSS_CLASS_SELECTOR.exec(selector)?.[1] ??
        CSS_UTILITY.exec(selector)?.[1];
      if (name) {
        const known = classes.get(name) ?? new Set<Family>();
        for (const family of families) {
          known.add(family);
        }
        classes.set(name, known);
      }
    }
  }
  return classes;
}

export function loadSelfColoredClasses(rootDir: string): SelfColoredClasses {
  const stylesDir = path.join(rootDir, 'packages/styles');
  if (!existsSync(stylesDir)) {
    return new Map();
  }
  const css = readdirSync(stylesDir)
    .filter((file) => file.endsWith('.css'))
    .map((file) => readFileSync(path.join(stylesDir, file), 'utf8'))
    .join('\n');
  return parseSelfColoredClasses(css);
}

export function listColorlessBorderFiles(rootDir: string): string[] {
  const output = execFileSync('git', ['ls-files', '--', 'apps/', 'packages/'], {
    cwd: rootDir,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });
  return output
    .split('\n')
    .filter(
      (file) =>
        SCANNED_EXTENSION.test(file) &&
        !isIgnoredPath(file) &&
        !GENERATED_PATH.test(file),
    )
    .filter((file) => existsSync(path.join(rootDir, file)));
}

/** Scans one source string; for tests. */
export function scanColorlessBorderSource(
  text: string,
  file = 'sample.tsx',
  selfColored: SelfColoredClasses = loadSelfColoredClasses(process.cwd()),
): HandBuiltFinding[] {
  return scanColorlessBorders(
    {
      file,
      sourceFile: parseSourceFile(file, text, true, scriptKindFor(file)),
      text,
    },
    selfColored,
  );
}

export function runColorlessBorderGuard(
  rootDir = process.cwd(),
): HandBuiltFinding[] {
  const selfColored = loadSelfColoredClasses(rootDir);
  return listColorlessBorderFiles(rootDir).flatMap((file) => {
    const text = readFileSync(path.join(rootDir, file), 'utf8');
    if (!RELEVANT_TEXT.test(text)) {
      return [];
    }
    return scanColorlessBorderSource(text, file, selfColored);
  });
}

const logger = {
  error: (message: string) => console.error(`[colorless-border] ${message}`),
  log: (message: string) => console.log(`[colorless-border] ${message}`),
};

if (import.meta.main) {
  const findings = runColorlessBorderGuard();
  if (findings.length > 0) {
    logger.error(
      'A border, divide, ring or outline width has no color class, so Tailwind draws it in currentColor (white text color in dark mode). Add the color next to the width under the same variants: border-border, divide-border, ring-ring, or a tinted border-<hue>/20. To keep a one-off, add `// ui-guard-allow:colorless-border -- reason`.',
    );
    for (const finding of findings) {
      logger.error(`- ${finding.file}:${finding.line} ${finding.detail}`);
    }
    process.exit(1);
  }
  logger.log('Every border, divide, ring and outline width has a color.');
}
