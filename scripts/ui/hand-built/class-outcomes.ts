/**
 * The class strings an expression can produce, one per outcome.
 *
 * `cn('border', isActive && 'border-primary')` has two outcomes,
 * `'border border-primary'` and `'border'`, and a guard that merged them
 * would miss that the resting state has no border color. This evaluator walks
 * a class expression the way it runs:
 *
 *  - string literals are one outcome; templates and `+` concatenate;
 *  - `cn`/`clsx`/`cx`/`twMerge`/`twJoin`/`classNames` join every argument;
 *  - `a && b` is `b` or nothing, `a ? b : c` is `b` or `c`, `a || b` is either;
 *  - an object in a class helper (`{ 'border-primary': isActive }`) may or may
 *    not add each key;
 *  - same-file constants, object maps (`TONES[tone]`, `styles.root`),
 *    same-file functions (every `return`) and `cva` definitions are inlined.
 *
 * Anything else becomes a placeholder token `«source»` so a rule can judge the
 * expression by name. Outcomes are deduplicated and capped; past the cap they
 * collapse into one merged outcome, which can only hide a finding, never
 * invent one.
 */

import ts from 'typescript';

const WHITESPACE_RUN_PATTERN = /\s+/;
const PLACEHOLDER_SPACE_PATTERN = /\s+/g;
const MAX_OUTCOMES = 128;
const MAX_DEPTH = 12;

export const CLASS_HELPERS = new Set([
  'cn',
  'clsx',
  'cx',
  'twMerge',
  'twJoin',
  'classNames',
  'classnames',
]);

/** A placeholder for an expression the evaluator cannot read. */
export function placeholderOf(source: string): string {
  return `«${source.replace(PLACEHOLDER_SPACE_PATTERN, '')}»`;
}

export function isPlaceholder(token: string): boolean {
  return token.startsWith('«') && token.endsWith('»');
}

export function unwrap(node: ts.Expression): ts.Expression {
  let current = node;
  while (
    ts.isParenthesizedExpression(current) ||
    ts.isAsExpression(current) ||
    ts.isSatisfiesExpression(current) ||
    ts.isNonNullExpression(current) ||
    ts.isTypeAssertionExpression(current)
  ) {
    current = current.expression;
  }
  return current;
}

function isBlockScope(node: ts.Node): boolean {
  return (
    ts.isSourceFile(node) ||
    ts.isBlock(node) ||
    ts.isModuleBlock(node) ||
    ts.isCaseBlock(node) ||
    ts.isCatchClause(node) ||
    ts.isForStatement(node) ||
    ts.isForInStatement(node) ||
    ts.isForOfStatement(node) ||
    ts.isFunctionLike(node)
  );
}

function bindingNames(name: ts.BindingName): string[] {
  if (ts.isIdentifier(name)) {
    return [name.text];
  }
  return name.elements.flatMap((element) =>
    ts.isOmittedExpression(element) ? [] : bindingNames(element.name),
  );
}

type Binding =
  | { kind: 'value'; node: ts.Expression }
  | { kind: 'function'; node: ts.FunctionLikeDeclaration }
  | { kind: 'opaque' };

/** Same-file bindings, resolved in their own lexical scope. */
export class ClassScope {
  private readonly scopes = new Map<ts.Node, Map<string, Binding>>();

  constructor(readonly sourceFile: ts.SourceFile) {
    const visit = (node: ts.Node): void => {
      if (ts.isVariableDeclaration(node)) {
        const list = node.parent;
        const isConst =
          ts.isVariableDeclarationList(list) &&
          (list.flags & ts.NodeFlags.Const) !== 0;
        const scope = this.scopeOf(node);
        if (ts.isIdentifier(node.name) && node.initializer && isConst) {
          const initializer = unwrap(node.initializer);
          this.bind(
            scope,
            node.name.text,
            ts.isArrowFunction(initializer) ||
              ts.isFunctionExpression(initializer)
              ? { kind: 'function', node: initializer }
              : { kind: 'value', node: initializer },
          );
        } else {
          for (const name of bindingNames(node.name)) {
            this.bind(scope, name, { kind: 'opaque' });
          }
        }
      } else if (ts.isFunctionDeclaration(node) && node.name && node.body) {
        this.bind(this.scopeOf(node), node.name.text, {
          kind: 'function',
          node,
        });
      }
      if (ts.isFunctionLike(node)) {
        for (const parameter of node.parameters) {
          for (const name of bindingNames(parameter.name)) {
            this.bind(node, name, { kind: 'opaque' });
          }
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(sourceFile);
  }

  private scopeOf(node: ts.Node): ts.Node {
    let current: ts.Node = node.parent;
    while (!isBlockScope(current)) {
      current = current.parent;
    }
    // A function declaration binds in the scope around it.
    if (current === node) {
      current = current.parent;
      while (!isBlockScope(current)) {
        current = current.parent;
      }
    }
    return current;
  }

  private bind(scope: ts.Node, name: string, binding: Binding): void {
    const bindings = this.scopes.get(scope) ?? new Map<string, Binding>();
    bindings.set(name, binding);
    this.scopes.set(scope, bindings);
  }

  resolve(identifier: ts.Identifier): Binding | undefined {
    for (
      let node: ts.Node | undefined = identifier.parent;
      node;
      node = node.parent
    ) {
      const binding = this.scopes.get(node)?.get(identifier.text);
      if (binding) {
        return binding;
      }
    }
    return undefined;
  }
}

function cap(outcomes: string[]): string[] {
  const unique = [...new Set(outcomes)];
  if (unique.length <= MAX_OUTCOMES) {
    return unique;
  }
  return [unique.join(' ')];
}

/** Every pairing of the outcomes, joined with `separator`. */
function cross(groups: string[][], separator: string): string[] {
  let result: string[] = [''];
  for (const group of groups) {
    const next: string[] = [];
    for (const left of result) {
      for (const right of group) {
        next.push(
          left && right && separator
            ? `${left}${separator}${right}`
            : `${left}${right}`,
        );
      }
    }
    result = cap(next);
  }
  return result;
}

function union(...groups: string[][]): string[] {
  return cap(groups.flat());
}

export function tokensOf(outcome: string): string[] {
  return outcome.split(WHITESPACE_RUN_PATTERN).filter(Boolean);
}

function propertyKeyText(name: ts.PropertyName): string | null {
  if (
    ts.isIdentifier(name) ||
    ts.isStringLiteral(name) ||
    ts.isNumericLiteral(name) ||
    ts.isNoSubstitutionTemplateLiteral(name)
  ) {
    return name.text;
  }
  return null;
}

function returnedExpressions(fn: ts.FunctionLikeDeclaration): ts.Expression[] {
  if (!fn.body) {
    return [];
  }
  if (!ts.isBlock(fn.body)) {
    return [fn.body];
  }
  const found: ts.Expression[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isFunctionLike(node)) {
      return;
    }
    if (ts.isReturnStatement(node) && node.expression) {
      found.push(node.expression);
    }
    ts.forEachChild(node, visit);
  };
  ts.forEachChild(fn.body, visit);
  return found;
}

export class ClassEvaluator {
  /** Every expression evaluated so far, so a caller can skip what it read. */
  readonly visited = new Set<ts.Node>();

  constructor(private readonly scope: ClassScope) {}

  /** The outcomes of a class expression (or a JSX attribute initializer). */
  outcomes(node: ts.Node, depth = 0): string[] {
    this.visited.add(node);
    if (ts.isExpression(node)) {
      this.visited.add(unwrap(node));
    }
    if (depth > MAX_DEPTH) {
      return [placeholderOf(node.getText())];
    }
    if (ts.isJsxExpression(node)) {
      return node.expression ? this.outcomes(node.expression, depth + 1) : [''];
    }
    if (!ts.isExpression(node)) {
      return [placeholderOf(node.getText())];
    }
    const expression = unwrap(node);
    const next = depth + 1;

    if (
      ts.isStringLiteral(expression) ||
      ts.isNoSubstitutionTemplateLiteral(expression)
    ) {
      return [expression.text];
    }
    if (ts.isTemplateExpression(expression)) {
      const groups: string[][] = [[expression.head.text]];
      for (const span of expression.templateSpans) {
        groups.push(this.outcomes(span.expression, next));
        groups.push([span.literal.text]);
      }
      return cross(groups, '');
    }
    if (
      ts.isNumericLiteral(expression) ||
      expression.kind === ts.SyntaxKind.TrueKeyword ||
      expression.kind === ts.SyntaxKind.FalseKeyword ||
      expression.kind === ts.SyntaxKind.NullKeyword ||
      ts.isPrefixUnaryExpression(expression) ||
      (ts.isIdentifier(expression) && expression.text === 'undefined')
    ) {
      return [''];
    }
    if (ts.isConditionalExpression(expression)) {
      return union(
        this.outcomes(expression.whenTrue, next),
        this.outcomes(expression.whenFalse, next),
      );
    }
    if (ts.isBinaryExpression(expression)) {
      const operator = expression.operatorToken.kind;
      if (operator === ts.SyntaxKind.AmpersandAmpersandToken) {
        return union(this.outcomes(expression.right, next), ['']);
      }
      if (
        operator === ts.SyntaxKind.BarBarToken ||
        operator === ts.SyntaxKind.QuestionQuestionToken
      ) {
        return union(
          this.outcomes(expression.left, next),
          this.outcomes(expression.right, next),
        );
      }
      if (operator === ts.SyntaxKind.PlusToken) {
        return cross(
          [
            this.outcomes(expression.left, next),
            this.outcomes(expression.right, next),
          ],
          '',
        );
      }
      // Comparisons and arithmetic produce no class names.
      return [''];
    }
    if (ts.isArrayLiteralExpression(expression)) {
      return this.joined(expression.elements, next);
    }
    if (ts.isObjectLiteralExpression(expression)) {
      return this.objectKeys(expression, next);
    }
    if (ts.isIdentifier(expression)) {
      const binding = this.scope.resolve(expression);
      if (binding?.kind === 'value') {
        return this.outcomes(binding.node, next);
      }
      return [placeholderOf(expression.text)];
    }
    if (
      ts.isPropertyAccessExpression(expression) ||
      ts.isElementAccessExpression(expression)
    ) {
      const values = this.memberValues(expression, next);
      return values
        ? union(...values.map((value) => this.outcomes(value, next)))
        : [placeholderOf(expression.getText())];
    }
    if (ts.isCallExpression(expression)) {
      return this.call(expression, next);
    }
    return [placeholderOf(expression.getText())];
  }

  /** Every argument or element joined with a space, as `cn` does. */
  joined(nodes: readonly ts.Node[], depth: number): string[] {
    return cross(
      nodes.map((node) =>
        ts.isSpreadElement(node)
          ? [placeholderOf(node.expression.getText())]
          : this.outcomes(node, depth),
      ),
      ' ',
    );
  }

  /** `{ 'border-primary': isActive }`: each key may or may not be added. */
  private objectKeys(
    expression: ts.ObjectLiteralExpression,
    depth: number,
  ): string[] {
    const groups: string[][] = [];
    for (const property of expression.properties) {
      if (ts.isPropertyAssignment(property)) {
        const value = unwrap(property.initializer);
        if (value.kind === ts.SyntaxKind.FalseKeyword) {
          continue;
        }
        const keys = ts.isComputedPropertyName(property.name)
          ? this.outcomes(property.name.expression, depth)
          : [propertyKeyText(property.name) ?? ''];
        groups.push(
          value.kind === ts.SyntaxKind.TrueKeyword ? keys : [...keys, ''],
        );
      } else if (ts.isShorthandPropertyAssignment(property)) {
        groups.push([property.name.text, '']);
      } else if (ts.isSpreadAssignment(property)) {
        groups.push([placeholderOf(property.expression.getText()), '']);
      }
    }
    return cross(groups, ' ');
  }

  /** The object or array literals an expression may evaluate to. */
  private literalsOf(
    node: ts.Expression,
    depth: number,
  ): (ts.ObjectLiteralExpression | ts.ArrayLiteralExpression)[] | null {
    if (depth > MAX_DEPTH) {
      return null;
    }
    const expression = unwrap(node);
    if (
      ts.isObjectLiteralExpression(expression) ||
      ts.isArrayLiteralExpression(expression)
    ) {
      return [expression];
    }
    if (ts.isIdentifier(expression)) {
      const binding = this.scope.resolve(expression);
      return binding?.kind === 'value'
        ? this.literalsOf(binding.node, depth + 1)
        : null;
    }
    if (
      ts.isPropertyAccessExpression(expression) ||
      ts.isElementAccessExpression(expression)
    ) {
      const values = this.memberValues(expression, depth + 1);
      if (!values) {
        return null;
      }
      const literals = values.map((value) => this.literalsOf(value, depth + 1));
      return literals.every((literal) => literal !== null)
        ? literals.flat()
        : null;
    }
    return null;
  }

  /** The values `MAP.key` or `MAP[key]` may read from a same-file literal. */
  private memberValues(
    expression: ts.PropertyAccessExpression | ts.ElementAccessExpression,
    depth: number,
  ): ts.Expression[] | null {
    const literals = this.literalsOf(expression.expression, depth);
    if (!literals) {
      return null;
    }
    const key = ts.isPropertyAccessExpression(expression)
      ? expression.name.text
      : ts.isStringLiteralLike(expression.argumentExpression) ||
          ts.isNumericLiteral(expression.argumentExpression)
        ? expression.argumentExpression.text
        : null;
    const values: ts.Expression[] = [];
    for (const literal of literals) {
      if (ts.isArrayLiteralExpression(literal)) {
        values.push(
          ...literal.elements.filter(
            (element): element is ts.Expression => !ts.isSpreadElement(element),
          ),
        );
        continue;
      }
      for (const property of literal.properties) {
        if (ts.isSpreadAssignment(property)) {
          return null;
        }
        const name =
          ts.isPropertyAssignment(property) ||
          ts.isShorthandPropertyAssignment(property)
            ? propertyKeyText(property.name)
            : null;
        if (key !== null && name !== key) {
          continue;
        }
        if (ts.isPropertyAssignment(property)) {
          values.push(property.initializer);
        } else if (ts.isShorthandPropertyAssignment(property)) {
          values.push(property.name);
        }
      }
    }
    // `MAP.length`, `styles.missing`: nothing to read here.
    return values.length > 0 ? values : null;
  }

  private call(expression: ts.CallExpression, depth: number): string[] {
    const callee = unwrap(expression.expression);
    if (ts.isIdentifier(callee) && CLASS_HELPERS.has(callee.text)) {
      return this.joined(expression.arguments, depth);
    }
    if (ts.isPropertyAccessExpression(callee)) {
      const method = callee.name.text;
      // `[a, b].join(' ')`, `[a, b].filter(Boolean).join(' ')`, `x.trim()`.
      if (method === 'join') {
        const receiver = unwrap(callee.expression);
        const array =
          ts.isCallExpression(receiver) &&
          ts.isPropertyAccessExpression(receiver.expression) &&
          receiver.expression.name.text === 'filter'
            ? unwrap(receiver.expression.expression)
            : receiver;
        if (ts.isArrayLiteralExpression(array)) {
          return this.joined(array.elements, depth);
        }
      }
      if (method === 'trim' || method === 'toString') {
        return this.outcomes(callee.expression, depth);
      }
    }
    if (ts.isIdentifier(callee)) {
      const binding = this.scope.resolve(callee);
      if (binding?.kind === 'function') {
        const returned = returnedExpressions(binding.node);
        if (returned.length > 0) {
          return union(...returned.map((value) => this.outcomes(value, depth)));
        }
      }
      if (binding?.kind === 'value') {
        const definition = unwrap(binding.node);
        if (isCvaCall(definition)) {
          return cross(
            [
              this.cvaOutcomes(definition, depth),
              this.cvaCallerClasses(expression, depth),
            ],
            ' ',
          );
        }
      }
    }
    return [placeholderOf(expression.getText())];
  }

  /** `cva(base, { variants, compoundVariants, defaultVariants })`. */
  cvaOutcomes(definition: ts.CallExpression, depth: number): string[] {
    this.visited.add(definition);
    const [base, config] = definition.arguments;
    const groups: string[][] = [base ? this.outcomes(base, depth) : ['']];
    const options =
      config && ts.isObjectLiteralExpression(unwrap(config))
        ? (unwrap(config) as ts.ObjectLiteralExpression)
        : null;
    if (!options) {
      return groups[0] ?? [''];
    }
    const section = (name: string): ts.Expression | undefined => {
      for (const property of options.properties) {
        if (
          ts.isPropertyAssignment(property) &&
          propertyKeyText(property.name) === name
        ) {
          return unwrap(property.initializer);
        }
      }
      return undefined;
    };
    const defaults = new Set<string>();
    const defaultSection = section('defaultVariants');
    if (defaultSection && ts.isObjectLiteralExpression(defaultSection)) {
      for (const property of defaultSection.properties) {
        const name = property.name ? propertyKeyText(property.name) : null;
        if (name) {
          defaults.add(name);
        }
      }
    }
    const variants = section('variants');
    if (variants && ts.isObjectLiteralExpression(variants)) {
      for (const group of variants.properties) {
        if (
          !ts.isPropertyAssignment(group) ||
          !ts.isObjectLiteralExpression(unwrap(group.initializer))
        ) {
          continue;
        }
        const name = propertyKeyText(group.name);
        const choices = (
          unwrap(group.initializer) as ts.ObjectLiteralExpression
        ).properties.flatMap((choice) =>
          ts.isPropertyAssignment(choice)
            ? this.outcomes(choice.initializer, depth)
            : [],
        );
        groups.push(name && defaults.has(name) ? choices : [...choices, '']);
      }
    }
    const compound = section('compoundVariants');
    if (compound && ts.isArrayLiteralExpression(compound)) {
      for (const entry of compound.elements) {
        if (!ts.isObjectLiteralExpression(entry)) {
          continue;
        }
        for (const property of entry.properties) {
          if (
            ts.isPropertyAssignment(property) &&
            ['class', 'className'].includes(
              propertyKeyText(property.name) ?? '',
            )
          ) {
            groups.push([...this.outcomes(property.initializer, depth), '']);
          }
        }
      }
    }
    return cross(groups, ' ');
  }

  /** The `className`/`class` a caller passes to a cva function. */
  private cvaCallerClasses(call: ts.CallExpression, depth: number): string[] {
    const [props] = call.arguments;
    if (!props || !ts.isObjectLiteralExpression(unwrap(props))) {
      return [''];
    }
    for (const property of (unwrap(props) as ts.ObjectLiteralExpression)
      .properties) {
      const name = property.name ? propertyKeyText(property.name) : null;
      if (name === 'className' || name === 'class') {
        return ts.isPropertyAssignment(property)
          ? this.outcomes(property.initializer, depth)
          : [placeholderOf(name)];
      }
      if (ts.isSpreadAssignment(property)) {
        return [placeholderOf(property.expression.getText())];
      }
    }
    return [''];
  }
}

export function isCvaCall(node: ts.Node): node is ts.CallExpression {
  return (
    ts.isCallExpression(node) &&
    ts.isIdentifier(node.expression) &&
    (node.expression.text === 'cva' || node.expression.text === 'tv')
  );
}
