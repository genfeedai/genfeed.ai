import { previewPolicyHolds } from '@mcp/services/mcp-policy-preview.util';
import { describe, expect, it, vi } from 'vitest';

const HOLD = {
  detail: 'Video is always reviewed by a member before it publishes.',
  index: 1,
  isClearedByConfirmation: true,
  platform: 'linkedin',
  rule: 'video_always_reviewed',
} as const;

/** A client that records what it was asked, so a test reads the requests back. */
function build(holds: unknown[] = [HOLD]) {
  const requests: unknown[] = [];
  const warnings: unknown[][] = [];
  const previewReleasePolicyHolds = vi.fn(async (input: unknown) => {
    requests.push(input);
    return holds;
  });
  return {
    client: { scheduler: { previewReleasePolicyHolds } as never },
    failWith(error: Error) {
      previewReleasePolicyHolds.mockRejectedValue(error);
    },
    logger: { warn: (...args: unknown[]) => warnings.push(args) },
    requests,
    warnings,
  };
}

describe('previewPolicyHolds', () => {
  it('previews every release of a batch and keeps their titles to name a hold', async () => {
    const { client, logger, requests } = build();
    const releases = [{ title: 'Monday' }, { title: 'Tuesday' }, {}];

    await expect(
      previewPolicyHolds(
        client,
        'create_scheduled_release',
        { releases },
        logger,
      ),
    ).resolves.toEqual({
      holds: [HOLD],
      kind: 'checked',
      titles: ['Monday', 'Tuesday', null],
    });
    expect(requests).toEqual([{ releases }]);
  });

  it('previews one release as a batch of one', async () => {
    const { client, logger, requests } = build([]);
    const release = { title: 'Launch' };

    await previewPolicyHolds(
      client,
      'create_scheduled_release',
      { release },
      logger,
    );

    expect(requests).toEqual([{ releases: [release] }]);
  });

  it.each([
    ['publish-now', undefined],
    ['resume', undefined],
    ['reopen', '2026-12-20T10:00:00.000Z'],
  ])('previews %s of an existing release', async (action, scheduledDate) => {
    const { client, logger, requests } = build([]);

    await previewPolicyHolds(
      client,
      'control_scheduled_release',
      {
        action,
        releaseId: 'release-1',
        ...(scheduledDate && { scheduledDate }),
      },
      logger,
    );

    expect(requests).toEqual([
      {
        action,
        releaseId: 'release-1',
        ...(scheduledDate && { scheduledDate }),
      },
    ]);
  });

  it.each([
    ['a release call with nothing to schedule', 'create_scheduled_release', {}],
    [
      'a pause',
      'control_scheduled_release',
      { action: 'pause', releaseId: 'r' },
    ],
    [
      'a cancel',
      'control_scheduled_release',
      { action: 'cancel', releaseId: 'r' },
    ],
    ['another tool', 'delete_asset', { assetId: 'asset-1' }],
  ])('does not preview %s', async (_label, name, args) => {
    const { client, logger, requests } = build();

    await expect(
      previewPolicyHolds(client, name, args, logger),
    ).resolves.toBeUndefined();
    expect(requests).toEqual([]);
  });

  it('reports a failed preview as unavailable, never as no hold', async () => {
    const { client, failWith, logger, warnings } = build();
    const failure = new Error('API unreachable');
    failWith(failure);

    await expect(
      previewPolicyHolds(
        client,
        'create_scheduled_release',
        { release: { title: 'Launch' } },
        logger,
      ),
    ).resolves.toEqual({ kind: 'unavailable' });
    expect(warnings).toEqual([
      [
        'Could not preview the brand Policy holds',
        expect.objectContaining({ errorName: 'Error' }),
      ],
    ]);
    expect(JSON.stringify(warnings)).not.toContain('API unreachable');
  });
});
