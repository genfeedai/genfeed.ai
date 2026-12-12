import { canRequesterAnswerOwnApproval } from '@api/collections/mcp-approvals/utils/mcp-approval-self-confirm.util';

const release = (...platforms: unknown[]) => ({
  scheduledDate: '2026-12-20T10:00:00.000Z',
  targets: platforms.map((platform) => ({
    credentialId: 'credential-1',
    platform,
  })),
});

describe('canRequesterAnswerOwnApproval (#13003)', () => {
  it('lets the requester answer the review card of posts they schedule', () => {
    expect(
      canRequesterAnswerOwnApproval('create_scheduled_release', {
        release: release('linkedin', 'instagram'),
      }),
    ).toBe(true);
    expect(
      canRequesterAnswerOwnApproval('create_scheduled_release', {
        releases: [release('x'), release('tiktok')],
      }),
    ).toBe(true);
  });

  it.each([
    ['a YouTube target', { release: release('linkedin', 'youtube') }],
    [
      'a YouTube post in a batch',
      { releases: [release('x'), release('youtube')] },
    ],
    ['a target with no platform', { release: release(undefined) }],
    ['a blank platform', { release: release('  ') }],
    ['a release with no targets', { release: release() }],
    ['no release', {}],
    ['arguments that are not an object', 'release'],
  ])('keeps owners and admins for %s', (_label, args) => {
    expect(
      canRequesterAnswerOwnApproval('create_scheduled_release', args),
    ).toBe(false);
  });

  it('keeps owners and admins for every other action', () => {
    expect(
      canRequesterAnswerOwnApproval('control_scheduled_release', {
        release: release('linkedin'),
      }),
    ).toBe(false);
  });
});
