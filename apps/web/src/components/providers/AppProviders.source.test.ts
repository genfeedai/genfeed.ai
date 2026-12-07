import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

describe('AppProviders source', () => {
  // Unit tests cannot see Next's instant-navigation validation worker, so guard
  // the cause itself: `next/dynamic({ ssr: false })` in the root layout asks
  // React for a browser-only render and breaks validation on every route.
  it('does not use next/dynamic in the root layout provider stack', () => {
    const source = readFileSync(join(__dirname, 'AppProviders.tsx'), 'utf8');

    expect(source).not.toMatch(/from 'next\/dynamic'/);
  });
});
