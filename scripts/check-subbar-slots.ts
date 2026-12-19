import { readFileSync } from 'node:fs';
import path from 'node:path';
import { globSync } from 'glob';
import ts from 'typescript';
import {
  parseSourceFile,
  scriptKindFor,
} from './architecture/parse-source-file';

/**
 * Every subbar has one slot contract. `Container`, `SectionTopbar`,
 * `AdminPageShell` and `ListPageLayout` each take refresh in `refresh`, and
 * their controls in the order `SubbarControls` owns: secondary actions,
 * Filters, views, date range, primary action. The "..." menu goes in
 * `overflow`, the first control of the bar's right cluster. So a page that
 * hands one of them a refresh button, a Filters menu or a date range picker in
 * a free-form controls prop (`right`, `actions`, ...) has drifted from the
 * shared design. `leading` (`search` on `AdminPageShell`) is the search row
 * under the title: anything but a search there adds a second row of controls.
 * A `Container` with `headerTabs` also needs its `label`: the
 * tabs sit on the title row, which otherwise reads "Page".
 */

const INCLUDE_GLOBS = [
  'apps/web/app/**/*.tsx',
  'apps/web/src/features/**/*.tsx',
];

const EXCLUDE_GLOBS = [
  '**/*.test.*',
  '**/*.spec.*',
  '**/dist/**',
  '**/node_modules/**',
  '**/.next/**',
];

const BAR_COMPONENTS = new Set([
  'AdminPageShell',
  'Container',
  'ListPageLayout',
  'SectionTopbar',
]);

/** Free-form control props: anything placed here lands in the controls cluster. */
const CONTROL_PROPS = new Set([
  'actions',
  'overflow',
  'primaryAction',
  'right',
  'secondaryActions',
  'views',
]);

/** A date range has the `dateRange` slot; the Filters menu is not its home. */
const DATE_RANGE_FORBIDDEN_PROPS = new Set([...CONTROL_PROPS, 'filters']);

const FILTER_COMPONENTS = new Set(['FilterMenu', 'FiltersButton']);

/** `FormDateRangePicker` is the alias some layouts import the picker under. */
const DATE_RANGE_COMPONENTS = new Set([
  'DateRangePicker',
  'FormDateRangePicker',
]);

/** The search row under the title, by the prop each bar takes it in. */
const SEARCH_PROPS = new Set(['leading', 'search']);

/** Their children are attached to the search input, so they belong to it. */
const SEARCH_COMPONENTS = new Set(['FiltersSearch', 'SearchField']);

/** Controls that need a slot on the title row. */
const NON_SEARCH_COMPONENTS = new Set([
  ...DATE_RANGE_COMPONENTS,
  ...FILTER_COMPONENTS,
  'Button',
  'ButtonRefresh',
  'Select',
  'SubbarControls',
  'ViewMenu',
]);

export interface SubbarSlotViolation {
  file: string;
  line: number;
  message: string;
}

function tagNameOf(node: ts.Node): string | undefined {
  return ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)
    ? node.tagName.getText()
    : undefined;
}

function collectTags(node: ts.Node, tags: string[]): void {
  const tagName = tagNameOf(node);
  if (tagName === 'SubbarControls') {
    // The cluster owns the order; what a page passes into its slots is fine.
    return;
  }
  if (tagName) {
    tags.push(tagName);
  }
  ts.forEachChild(node, (child) => collectTags(child, tags));
}

/** Finds the first control that sits in a search prop outside the search. */
function findNonSearchControl(node: ts.Node): string | undefined {
  if (
    ts.isJsxElement(node) &&
    SEARCH_COMPONENTS.has(node.openingElement.tagName.getText())
  ) {
    return undefined;
  }
  const tagName = tagNameOf(node);
  if (tagName && NON_SEARCH_COMPONENTS.has(tagName)) {
    return tagName;
  }
  return ts.forEachChild(node, findNonSearchControl);
}

export function findSubbarSlotViolations(
  file: string,
  source: string,
): SubbarSlotViolation[] {
  const sourceFile = parseSourceFile(file, source, true, scriptKindFor(file));
  const violations: SubbarSlotViolation[] = [];

  const visit = (node: ts.Node): void => {
    const barName = tagNameOf(node);
    if (
      barName &&
      BAR_COMPONENTS.has(barName) &&
      (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node))
    ) {
      const attributes = node.attributes.properties;
      const hasSpread = attributes.some(ts.isJsxSpreadAttribute);
      const propNames = new Set(
        attributes.flatMap((attribute) =>
          ts.isJsxAttribute(attribute) ? [attribute.name.getText()] : [],
        ),
      );
      // Header tabs share the title row; without a label that title reads
      // "Page".
      if (
        barName === 'Container' &&
        !hasSpread &&
        propNames.has('headerTabs') &&
        !propNames.has('label')
      ) {
        violations.push({
          file,
          line:
            sourceFile.getLineAndCharacterOfPosition(node.getStart()).line + 1,
          message:
            '<Container headerTabs> has no `label`. Pass the page title so the header does not read "Page".',
        });
      }
      for (const attribute of attributes) {
        const propName = ts.isJsxAttribute(attribute)
          ? attribute.name.getText()
          : '';
        if (!ts.isJsxAttribute(attribute) || !attribute.initializer) {
          continue;
        }
        if (SEARCH_PROPS.has(propName)) {
          const control = findNonSearchControl(attribute.initializer);
          if (control) {
            violations.push({
              file,
              line:
                sourceFile.getLineAndCharacterOfPosition(attribute.getStart())
                  .line + 1,
              message: `<${barName} ${propName}> holds a ${control}. That row is for the search only. Pass other controls through the slots of SubbarControls.`,
            });
          }
          continue;
        }
        if (!DATE_RANGE_FORBIDDEN_PROPS.has(propName)) {
          continue;
        }

        const tags: string[] = [];
        collectTags(attribute.initializer, tags);
        const line =
          sourceFile.getLineAndCharacterOfPosition(attribute.getStart()).line +
          1;

        if (tags.some((tag) => DATE_RANGE_COMPONENTS.has(tag))) {
          violations.push({
            file,
            line,
            message: `<${barName} ${propName}> holds a date range picker. Pass it in the \`dateRange\` slot.`,
          });
        }
        if (!CONTROL_PROPS.has(propName)) {
          continue;
        }
        if (tags.includes('ButtonRefresh')) {
          violations.push({
            file,
            line,
            message: `<${barName} ${attribute.name.getText()}> holds a ButtonRefresh. Pass it in the \`refresh\` slot.`,
          });
        }
        if (tags.some((tag) => FILTER_COMPONENTS.has(tag))) {
          violations.push({
            file,
            line,
            message: `<${barName} ${attribute.name.getText()}> holds a Filters menu outside SubbarControls. Attach it inside the page's SearchField, or pass it as \`filters\` of SubbarControls.`,
          });
        }
      }
    }
    ts.forEachChild(node, visit);
  };

  visit(sourceFile);
  return violations;
}

function main(): void {
  const root = process.cwd();
  const files = globSync(INCLUDE_GLOBS, {
    cwd: root,
    ignore: EXCLUDE_GLOBS,
  }).sort();

  const violations = files.flatMap((file) =>
    findSubbarSlotViolations(
      file.split(path.sep).join('/'),
      readFileSync(path.join(root, file), 'utf8'),
    ),
  );

  if (violations.length === 0) {
    console.log('[CheckSubbarSlots] Subbars use the shared slot contract.');
    return;
  }

  for (const violation of violations) {
    console.error(
      `[CheckSubbarSlots] ${violation.file}:${violation.line} ${violation.message}`,
    );
  }
  process.exit(1);
}

if (import.meta.main) {
  main();
}
