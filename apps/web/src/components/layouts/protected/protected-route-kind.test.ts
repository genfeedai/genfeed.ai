import { describe, expect, it } from 'vitest';
import { isProtectedFullHeightRoute } from './protected-route-kind';

describe('isProtectedFullHeightRoute', () => {
  it.each(['/playground', '/agent', '/agent/thread-1'])(
    'locks %s to the screen',
    (pathname) => {
      expect(isProtectedFullHeightRoute(pathname)).toBe(true);
    },
  );

  it.each(['/library/assets', '/workspace/overview', '/agents'])(
    'lets %s scroll as a page',
    (pathname) => {
      expect(isProtectedFullHeightRoute(pathname)).toBe(false);
    },
  );
});
