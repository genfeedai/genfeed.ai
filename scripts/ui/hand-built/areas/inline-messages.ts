import ts from 'typescript';
import type { HandBuiltArea, HandBuiltFinding } from '../core';
import { finding, SHARED_PACKAGE, tagNameOf, walkJsx } from '../jsx';
import { collectStrings } from '../restyle';

/**
 * A one-line status, help or error message is `InlineMessage` from
 * `@ui/primitives/inline-message`: pick a `tone` (error, muted, warning,
 * success, default) and a `size` (sm, xs); the live role follows the tone. A
 * `<p>` or `<span>` that announces itself (`role="alert|status"`) or colours
 * its copy with a status tone (`text-destructive`, `text-warning`,
 * `text-success`) is a hand-built copy of it.
 *
 * Out of scope: `sr-only` copy, a lone glyph (the required `*`, a `!`), a
 * tone used as a fill (`bg-*`, a pill or badge), hover-only tones, and
 * interactive or decorative elements. A notice with a title or actions is
 * `Alert`; a whole empty or loading region is `EmptyState` or `Loading`.
 */

const MESSAGE_TAGS = new Set(['p', 'span']);
const LIVE_ROLE = /^(alert|status)$/;
const TONE_TEXT = /^text-(destructive|warning|success)(\/\d+)?$/;
const FILL = /^(bg|rounded|border)(-|$)/;
const GLYPH_ONLY = /^[*!•·]$/;
const WHITESPACE_RUN_PATTERN = /\s+/;
const SKIPPED_ATTRIBUTES = [
  'aria-hidden',
  'onClick',
  'onKeyDown',
  'onPointerDown',
];

const RULE = 'inline-message-hand-built';

function attribute(
  tag: ts.JsxOpeningElement | ts.JsxSelfClosingElement,
  name: string,
  sourceFile: ts.SourceFile,
): ts.JsxAttribute | undefined {
  return tag.attributes.properties.find(
    (property): property is ts.JsxAttribute =>
      ts.isJsxAttribute(property) && property.name.getText(sourceFile) === name,
  );
}

/** Copy of the element: its text and expressions, ignoring whitespace. */
function copyOf(element: ts.JsxElement, sourceFile: ts.SourceFile): string {
  return element.children
    .map((child) =>
      ts.isJsxText(child) ? child.text.trim() : child.getText(sourceFile),
    )
    .join('')
    .trim();
}

const area: HandBuiltArea = {
  id: 'inline-messages',
  scan: (source) => {
    if (SHARED_PACKAGE.test(source.file)) {
      return [];
    }
    const { sourceFile } = source;
    const findings: HandBuiltFinding[] = [];
    walkJsx(source, (tag, _children, constants) => {
      if (
        !MESSAGE_TAGS.has(tagNameOf(source, tag)) ||
        SKIPPED_ATTRIBUTES.some((name) => attribute(tag, name, sourceFile))
      ) {
        return;
      }

      const classStrings: string[] = [];
      const className = attribute(tag, 'className', sourceFile);
      if (className?.initializer) {
        collectStrings(className.initializer, constants, classStrings);
      }
      // Only the resting look: a `hover:` or `dark:` tone is not the message.
      const tokens = classStrings
        .join(' ')
        .split(WHITESPACE_RUN_PATTERN)
        .filter((token) => token.length > 0 && !token.includes(':'));
      if (tokens.includes('sr-only') || tokens.some((t) => FILL.test(t))) {
        return;
      }

      const roleStrings: string[] = [];
      const role = attribute(tag, 'role', sourceFile);
      if (role?.initializer) {
        collectStrings(role.initializer, constants, roleStrings);
      }
      const isLive = roleStrings.some((value) => LIVE_ROLE.test(value));
      const isToned = tokens.some((token) => TONE_TEXT.test(token));
      if (!isLive && !isToned) {
        return;
      }

      const element = tag.parent;
      if (ts.isJsxElement(element)) {
        const copy = copyOf(element, sourceFile);
        if (copy.length === 0 || GLYPH_ONLY.test(copy)) {
          return;
        }
      }

      findings.push(
        ...finding(
          source,
          tag,
          RULE,
          isLive
            ? `<${tagNameOf(source, tag)} role> by hand. Use <InlineMessage tone size> from @ui/primitives/inline-message; its role follows the tone.`
            : `<${tagNameOf(source, tag)}> coloured with a status tone. Use <InlineMessage tone="error|warning|success"> (as="span" inline).`,
        ),
      );
    });
    return findings;
  },
};

export default area;
