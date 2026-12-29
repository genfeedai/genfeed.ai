import { beforeAll, expect, it } from 'vitest';

let isLoaded = false;

// Vitest runs the function a `beforeAll` returns after every `afterAll`, the
// ones in vitest.setup.ts included, so this sees the state the next file gets.
beforeAll(() => () => {
  expect(isLoaded, 'the lazy import was still running').toBe(true);
});

it('finishes a lazy import before the next file can start', () => {
  // Any module the setup file has not loaded: this one pulls in the catalog.
  void import('./next-intl.stub').then(() => {
    isLoaded = true;
  });

  expect(isLoaded).toBe(false);
});
