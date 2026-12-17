import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);

describe('native versions', () => {
  // A newer React Native than the Expo SDK supports passes every JavaScript
  // check and then fails to compile in Xcode.
  it('uses the React Native version this Expo SDK is built for', () => {
    const manifest: { dependencies: Record<string, string> } = JSON.parse(
      readFileSync(path.resolve(__dirname, '../package.json'), 'utf8'),
    );
    const supported: Record<
      string,
      string
    > = require('expo/bundledNativeModules.json');

    expect(manifest.dependencies['react-native']).toBe(
      supported['react-native'],
    );
  });
});
