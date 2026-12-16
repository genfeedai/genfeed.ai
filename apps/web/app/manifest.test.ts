import { APP_ROUTES } from '@genfeedai/contracts/constants';
import { describe, expect, it } from 'vitest';
import manifest from './manifest';

describe('web app manifest', () => {
  it('starts the installed app on the root, which resolves the workspace', () => {
    expect(manifest().start_url).toBe(APP_ROUTES.ROOT);
  });
});
