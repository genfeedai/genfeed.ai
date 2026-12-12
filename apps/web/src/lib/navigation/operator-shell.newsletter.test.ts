import { describe, expect, it } from 'vitest';
import { normalizeProtectedPathname } from './operator-shell';

describe('Newsletter operator shell registration', () => {
  it.each([
    '/acme/coffee/newsletter/issues',
    '/acme/~/newsletter/subscribers',
    '/newsletter/write',
  ])('recognizes the product root in %s', (path) => {
    expect(normalizeProtectedPathname(path)).toBe(
      path.startsWith('/newsletter')
        ? path
        : path.replace(/^\/acme\/(coffee|~)/, ''),
    );
  });
});
