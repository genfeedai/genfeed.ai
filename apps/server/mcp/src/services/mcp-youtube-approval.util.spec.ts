import { namesYoutubeTarget } from '@mcp/services/mcp-youtube-approval.util';
import { describe, expect, it } from 'vitest';

const release = (platform: unknown) => ({
  targets: [{ credentialId: 'credential-1', platform }],
});

describe('namesYoutubeTarget', () => {
  it.each([
    ['a release', { release: release('youtube') }],
    [
      'a release in a batch',
      { releases: [release('linkedin'), release('youtube')] },
    ],
    ['a platform in capitals', { release: release('YouTube') }],
  ])('finds YouTube in %s', (_label, args) => {
    expect(namesYoutubeTarget(args)).toBe(true);
  });

  it.each([
    ['another platform', { release: release('linkedin') }],
    ['no platform', { release: release(undefined) }],
    ['no release', { action: 'publish-now', releaseId: 'release-1' }],
    ['no arguments', undefined],
    ['a release with no targets', { release: { title: 'x' } }],
  ])('finds nothing in %s', (_label, args) => {
    expect(namesYoutubeTarget(args)).toBe(false);
  });
});
