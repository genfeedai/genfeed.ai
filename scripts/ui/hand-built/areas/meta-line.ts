import ts from 'typescript';
import {
  type HandBuiltFinding,
  type HandBuiltSource,
  isAllowed,
  lineOf,
} from '../core';
import { SHARED_PACKAGE } from '../jsx';

/**
 * A `a · b · c` metadata line is `MetaLine` from `@ui/typography/meta-line`:
 * it drops empty items, hides the separator from screen readers and owns the
 * type. Two shapes are flagged when they reach the screen:
 * - `.join(' · ')`, written in the JSX or bound to a name that is rendered
 * - a `·` or `•` separator typed into JSX children
 *
 * Plain strings for attributes (`title`, `aria-label`), toasts, props and
 * exports are not flagged. Terminal (Ink) and Open Graph image renderers are
 * skipped: neither can render `MetaLine`.
 */
const JOIN_RULE = 'meta-line-join';
const SEPARATOR_RULE = 'meta-line-separator';

const SEPARATOR = /(^|\s)([·•]|&middot;|&bull;)(\s|$)/;
const NON_DOM_RENDERER = /^packages\/cli\/|(^|\/)og\//;

function isSeparatorJoin(node: ts.Node): node is ts.CallExpression {
  if (
    !ts.isCallExpression(node) ||
    !ts.isPropertyAccessExpression(node.expression) ||
    node.expression.name.text !== 'join'
  ) {
    return false;
  }
  const separator = node.arguments[0];
  return (
    separator !== undefined &&
    ts.isStringLiteralLike(separator) &&
    SEPARATOR.test(separator.text)
  );
}

function contains(
  node: ts.Node,
  predicate: (child: ts.Node) => boolean,
): boolean {
  return (
    predicate(node) ||
    (ts.forEachChild(node, (child) =>
      contains(child, predicate) ? true : undefined,
    ) ??
      false)
  );
}

/** Names whose value is, or is returned by, a separator join. */
function joinedNames(sourceFile: ts.SourceFile): Set<string> {
  const names = new Set<string>();
  function visit(node: ts.Node): void {
    if (
      ts.isVariableDeclaration(node) &&
      ts.isIdentifier(node.name) &&
      node.initializer &&
      contains(node.initializer, isSeparatorJoin)
    ) {
      names.add(node.name.text);
    }
    if (
      ts.isFunctionDeclaration(node) &&
      node.name &&
      node.body &&
      contains(node.body, isSeparatorJoin)
    ) {
      names.add(node.name.text);
    }
    ts.forEachChild(node, visit);
  }
  visit(sourceFile);
  return names;
}

/** `{...}` that renders: a child of an element or fragment, not an attribute. */
function isRenderedExpression(node: ts.Node): node is ts.JsxExpression {
  return (
    ts.isJsxExpression(node) &&
    (ts.isJsxElement(node.parent) || ts.isJsxFragment(node.parent))
  );
}

const area: HandBuiltArea = {
  id: 'meta-line',
  scan: (source: HandBuiltSource) => {
    if (
      SHARED_PACKAGE.test(source.file) ||
      NON_DOM_RENDERER.test(source.file)
    ) {
      return [];
    }
    const findings = new Map<string, HandBuiltFinding>();
    const names = joinedNames(source.sourceFile);

    const report = (node: ts.Node, rule: string, detail: string) => {
      if (isAllowed(source, node, rule)) {
        return;
      }
      const line = lineOf(source.sourceFile, node);
      findings.set(`${rule}:${line}`, {
        detail,
        file: source.file,
        line,
        rule,
      });
    };

    /** Walks one rendered expression without entering nested attributes. */
    function visitRendered(node: ts.Node): void {
      if (
        ts.isJsxAttribute(node) ||
        ts.isJsxElement(node) ||
        ts.isJsxFragment(node) ||
        ts.isJsxSelfClosingElement(node)
      ) {
        return;
      }
      // A condition decides what renders; it is not rendered itself.
      if (ts.isConditionalExpression(node)) {
        visitRendered(node.whenTrue);
        visitRendered(node.whenFalse);
        return;
      }
      if (
        ts.isBinaryExpression(node) &&
        node.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken
      ) {
        visitRendered(node.right);
        return;
      }
      // `value.length` and `item.query` render the member, not the binding.
      const isRenderedName =
        ts.isIdentifier(node) &&
        names.has(node.text) &&
        !ts.isPropertyAccessExpression(node.parent);
      if (isSeparatorJoin(node) || isRenderedName) {
        report(
          node,
          JOIN_RULE,
          "A rendered .join(' · ') line. Use <MetaLine items={...} />.",
        );
      }
      if (
        (ts.isStringLiteralLike(node) ||
          ts.isTemplateHead(node) ||
          ts.isTemplateMiddleOrTemplateTail(node)) &&
        !(ts.isCallExpression(node.parent) && isSeparatorJoin(node.parent)) &&
        SEPARATOR.test(node.text)
      ) {
        report(
          node,
          SEPARATOR_RULE,
          'A typed · separator in rendered text. Use <MetaLine items={...} />.',
        );
      }
      ts.forEachChild(node, visitRendered);
    }

    function walk(node: ts.Node): void {
      if (ts.isJsxText(node) && SEPARATOR.test(node.text)) {
        report(
          node,
          SEPARATOR_RULE,
          'A typed · separator in rendered text. Use <MetaLine items={...} />.',
        );
      }
      if (isRenderedExpression(node) && node.expression) {
        visitRendered(node.expression);
      }
      ts.forEachChild(node, walk);
    }
    walk(source.sourceFile);
    return [...findings.values()];
  },
};

export default area;
