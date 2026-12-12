import type { MatcherFunction } from '@testing-library/react';

/**
 * Matches the innermost element whose whole text is `expected`. `MetaLine`
 * splits a line across the items and separators, so the default text matcher,
 * which reads one element's own text nodes, cannot find the line.
 */
export function metaLineText(expected: string | RegExp): MatcherFunction {
  const matches = (node: Element): boolean => {
    const text = (node.textContent ?? '').replace(/\s+/g, ' ').trim();
    return typeof expected === 'string'
      ? text === expected
      : expected.test(text);
  };

  return (_content, element) =>
    element !== null &&
    matches(element) &&
    !Array.from(element.children).some(matches);
}
