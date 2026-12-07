import { previewPolicyHolds } from '@mcp/services/mcp-policy-preview.util';
import { describe, expect, it, vi } from 'vitest';

const HOLD = {
  detail: 'Video is always reviewed by a member before it publishes.',
  index: 1,
  isClearedByConfirmation: true,
  platform: 'linkedin',
  rule: 'video_always_reviewed',
} as const;

function build(holds: unknown[] = [HOLD]) {
  const previewReleasePolicyHolds = vi.fn().mockResolvedValue(holds);
  return {
    client: { scheduler: { previewReleasePolicyHolds } },
    logger: { warn: vi.fn() },
    previewReleasePolicyHolds,
  };
}

describe('previewPolicyHolds', () => {
  it('previews every release of a batch and keeps their titles to name a hold', async () => {
    const { client, logger, previewReleasePolicyHolds } = build();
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
    expect(previewReleasePolicyHolds).toHaveBeenCalledWith({ releases });
  });

  it('previews one release as a batch of one', async () => {
    const { client, logger, previewReleasePolicyHolds } = build([]);
    const release = { title: 'Launch' };

    await previewPolicyHolds(
      client,
      'create_scheduled_release',
      { release },
      logger,
    );

    expect(previewReleasePolicyHolds).toHaveBeenCalledWith({
      releases: [release],
    });
  });

  it.each([
    ['publish-now', undefined],
    ['resume', undefined],
    ['reopen', '2026-12-20T10:00:00.000Z'],
  ])('previews %s of an existing release', async (action, scheduledDate) => {
    const { client, logger, previewReleasePolicyHolds } = build([]);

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

    expect(previewReleasePolicyHolds).toHaveBeenCalledWith({
      action,
      releaseId: 'release-1',
      ...(scheduledDate && { scheduledDate }),
    });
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
    const { client, logger, previewReleasePolicyHolds } = build();

    await expect(
      previewPolicyHolds(client, name, args, logger),
    ).resolves.toBeUndefined();
    expect(previewReleasePolicyHolds).not.toHaveBeenCalled();
  });

  it('reports a failed preview as unavailable, never as no hold', async () => {
    const { client, logger, previewReleasePolicyHolds } = build();
    const failure = new Error('API unreachable');
    previewReleasePolicyHolds.mockRejectedValue(failure);

    await expect(
      previewPolicyHolds(
        client,
        'create_scheduled_release',
        { release: { title: 'Launch' } },
        logger,
      ),
    ).resolves.toEqual({ kind: 'unavailable' });
    expect(logger.warn).toHaveBeenCalledWith(
      'Could not preview the brand Policy holds',
      failure,
    );
  });
});
