import { FalOutOfCreditError } from '@api/services/integrations/fal/errors/fal-out-of-credit.error';
import { generationKindsWithOff } from '@api/shared/services/generation-kind-access/generation-kind-access.testing';
import { describe, expect, it, vi } from 'vitest';
import { AgentFalTransformService } from './agent-fal-transform.service';

const ctx = { organizationId: 'org', brandId: 'brand', userId: 'actor' };
function harness(generationKinds = generationKindsWithOff()) {
  const findFirst = vi.fn().mockResolvedValue({
    s3Key: 'owned/source',
    metadata: { width: 640, height: 480 },
  });
  const lookupApiKeyWithIdentity = vi
    .fn()
    .mockResolvedValue({ apiKey: 'tenant-key', credentialId: 'v1' });
  const submitQueuedMedia = vi.fn(
    async (endpoint: string) => `fal-request:${endpoint}:req-1`,
  );
  const readQueuedMedia = vi.fn().mockResolvedValue({
    state: 'completed',
    asset: { url: 'https://output.example/result' },
  });
  const probeMediaFromUrl = vi.fn().mockResolvedValue(null);
  const credits = {
    reserveCredits: vi.fn().mockResolvedValue({ id: 'hold' }),
    settleReservation: vi.fn().mockResolvedValue(undefined),
    releaseReservation: vi.fn().mockResolvedValue(undefined),
  };
  const service = new AgentFalTransformService(
    generationKinds,
    { ingredient: { findFirst } } as never,
    { lookupApiKeyWithIdentity } as never,
    { submitQueuedMedia, readQueuedMedia, isConfigured: () => true } as never,
    {
      tokenEncryptionKey: 'test-only',
      mediaUrlConfig: { cdnUrl: 'https://cdn.example' },
    } as never,
    credits as never,
    { probeMediaFromUrl } as never,
  );
  return {
    probeMediaFromUrl,
    credits,
    service,
    findFirst,
    lookupApiKeyWithIdentity,
    submitQueuedMedia,
    readQueuedMedia,
  };
}
describe('Library fal transforms', () => {
  it.each([
    [
      'segment_image',
      {
        imageId: 'source',
        pointPrompts: [{ x: 2, y: 4, objectId: 1, label: 0 }],
        boxPrompts: [{ xMin: 0, yMin: 0, xMax: 64, yMax: 64, objectId: 1 }],
        applyMask: false,
      },
      'fal-ai/sam-3/image',
      {
        image_url: 'https://cdn.example/owned/source',
        point_prompts: [{ x: 2, y: 4, label: 0, object_id: 1 }],
        box_prompts: [
          { x_min: 0, y_min: 0, x_max: 64, y_max: 64, object_id: 1 },
        ],
        apply_mask: false,
        prompt: '',
      },
      'image',
    ],
    [
      'segment_video',
      { videoId: 'source', prompt: 'wheel' },
      'fal-ai/sam-3/video',
      {
        video_url: 'https://cdn.example/owned/source',
        prompt: 'wheel',
        apply_mask: true,
        video_output_type: 'VP9 (.webm)',
      },
      'video',
    ],
    [
      'video_sfx',
      { videoId: 'source', prompt: 'rain', soundDuration: 12 },
      'mirelo-ai/sfx2.0/video-to-audio',
      {
        video_url: 'https://cdn.example/owned/source',
        duration: 12,
        text_prompt: 'rain',
        num_samples: 1,
        preserve_speech: false,
      },
      'audio',
    ],
  ] as const)(
    'submits %s on the tenant key and returns a scoped result',
    async (operation, params, endpoint, input, kind) => {
      const { service, submitQueuedMedia, findFirst } = harness();
      const start = await service.run(operation, params, ctx);
      expect(findFirst.mock.calls[0][0].where).toMatchObject({
        organizationId: 'org',
        brandId: 'brand',
        id: 'source',
        isDeleted: false,
      });
      expect(submitQueuedMedia).toHaveBeenCalledWith(
        endpoint,
        expect.objectContaining(input),
        'tenant-key',
      );
      expect(start).toMatchObject({
        creditsUsed: 0,
        success: true,
        data: { kind, billingMode: 'byok', status: 'PROCESSING' },
      });
      const jobId = (start.data as { jobId: string }).jobId;
      expect(
        await service.run('transform_status', { jobId }, ctx),
      ).toMatchObject({
        success: true,
        data: {
          kind,
          status: 'COMPLETED',
          url: 'https://output.example/result',
        },
      });
    },
  );
  it.each([
    ['segment_image', { imageId: 'source', prompt: 'wheel' }, 'image'],
    ['segment_video', { videoId: 'source', prompt: 'wheel' }, 'video'],
    ['video_sfx', { videoId: 'source', prompt: 'rain' }, 'video'],
  ] as const)(
    'refuses %s, holding and sending nothing, when that kind is off',
    async (operation, params, kind) => {
      const { credits, service, submitQueuedMedia } = harness(
        generationKindsWithOff(kind),
      );

      await expect(
        service.run(operation, { ...params, maximumCredits: 500 }, ctx),
      ).rejects.toMatchObject({ kind, status: 403 });

      expect(credits.reserveCredits).not.toHaveBeenCalled();
      expect(submitQueuedMedia).not.toHaveBeenCalled();
    },
  );
  it('rejects forged, cross-scope and rotated-key receipts before provider lookup', async () => {
    const { service, readQueuedMedia, lookupApiKeyWithIdentity } = harness();
    const start = await service.run('video_sfx', { videoId: 'source' }, ctx);
    const jobId = (start.data as { jobId: string }).jobId;
    for (const other of [
      { userId: 'other' },
      { brandId: 'other' },
      { organizationId: 'other' },
    ]) {
      expect(
        (await service.run('transform_status', { jobId }, { ...ctx, ...other }))
          .success,
      ).toBe(false);
    }
    expect(
      (
        await service.run(
          'transform_status',
          { jobId: jobId.replace('req-1', 'req-2') },
          ctx,
        )
      ).success,
    ).toBe(false);
    lookupApiKeyWithIdentity.mockResolvedValue({
      apiKey: 'new-key',
      credentialId: 'v2',
    });
    expect(
      (await service.run('transform_status', { jobId }, ctx)).success,
    ).toBe(false);
    expect(readQueuedMedia).not.toHaveBeenCalled();
  });
  it('never submits invalid prompts, missing assets or missing credentials', async () => {
    const { service, findFirst, lookupApiKeyWithIdentity, submitQueuedMedia } =
      harness();
    for (const input of [
      {},
      { prompt: ' ' },
      { pointPrompts: [{ x: 640, y: 0 }] },
      { boxPrompts: [{ xMin: 1, xMax: 0, yMin: 1, yMax: 3 }] },
    ]) {
      expect(
        (
          await service.run(
            'segment_image',
            { imageId: 'source', ...input },
            ctx,
          )
        ).success,
      ).toBe(false);
    }
    expect(
      (
        await service.run(
          'video_sfx',
          { videoId: 'source', soundDuration: 601 },
          ctx,
        )
      ).success,
    ).toBe(false);
    findFirst.mockResolvedValueOnce(null);
    expect(
      (await service.run('video_sfx', { videoId: 'missing' }, ctx)).success,
    ).toBe(false);
    lookupApiKeyWithIdentity.mockResolvedValue(undefined);
    expect(
      (await service.run('video_sfx', { videoId: 'source' }, ctx)).success,
    ).toBe(false);
    expect(submitQueuedMedia).not.toHaveBeenCalled();
  });
});

it.each([
  ['segment_image', { imageId: 'source', prompt: 'ball' }],
  ['segment_video', { videoId: 'source', prompt: 'ball' }],
  ['video_sfx', { videoId: 'source', soundDuration: 12 }],
] as const)(
  'quotes and settles hosted %s once and polls without BYOK',
  async (operation, params) => {
    const {
      service,
      credits,
      submitQueuedMedia,
      readQueuedMedia,
      lookupApiKeyWithIdentity,
      probeMediaFromUrl,
    } = harness();
    probeMediaFromUrl.mockResolvedValue({ durationSeconds: 20, frameRate: 24 });
    const quote = await service.run(
      operation,
      { ...params, maximumCredits: 0 },
      ctx,
    );
    const amount = Number(quote.data?.credits);
    expect(amount).toBeGreaterThan(1);
    expect(
      (
        await service.run(
          operation,
          { ...params, maximumCredits: amount - 1 },
          ctx,
        )
      ).success,
    ).toBe(false);
    expect(credits.reserveCredits).not.toHaveBeenCalled();
    expect(submitQueuedMedia).not.toHaveBeenCalled();
    const result = await service.run(
      operation,
      { ...params, maximumCredits: amount },
      ctx,
    );
    expect(result).toMatchObject({
      success: true,
      creditsUsed: amount,
      isBillingDelegated: true,
      data: { billingMode: 'credits' },
    });
    expect(credits.settleReservation).toHaveBeenCalledWith(
      expect.objectContaining({ actualAmount: amount, reservationId: 'hold' }),
    );
    expect(submitQueuedMedia).toHaveBeenCalledWith(
      expect.any(String),
      expect.any(Object),
      undefined,
    );
    const jobId = result.data?.jobId;
    expect(
      (
        await service.run(
          'transform_status',
          { jobId },
          { ...ctx, userId: 'other' },
        )
      ).success,
    ).toBe(false);
    expect(readQueuedMedia).not.toHaveBeenCalled();
    expect(
      (await service.run('transform_status', { jobId }, ctx)).creditsUsed,
    ).toEqual(0);
    expect(readQueuedMedia).toHaveBeenCalledWith(
      expect.any(String),
      undefined,
      expect.any(String),
    );
    expect(lookupApiKeyWithIdentity).not.toHaveBeenCalled();
    expect(credits.reserveCredits).toHaveBeenCalledTimes(1);
  },
);
it('refuses unknown frame counts and releases the hold on submission failure', async () => {
  const { service, credits, submitQueuedMedia } = harness();
  const input = { videoId: 'source', prompt: 'ball', maximumCredits: 500 };
  expect((await service.run('segment_video', input, ctx)).success).toBe(false);
  expect(credits.reserveCredits).not.toHaveBeenCalled();
  submitQueuedMedia.mockRejectedValueOnce(new Error('offline'));
  expect((await service.run('video_sfx', input, ctx)).success).toBe(false);
  expect(credits.releaseReservation).toHaveBeenCalledWith({
    reservationId: 'hold',
    organizationId: 'org',
  });
  expect(credits.settleReservation).not.toHaveBeenCalled();
});

it('says fal is out of credit instead of asking the caller to check fal', async () => {
  const { service, credits, submitQueuedMedia } = harness();
  submitQueuedMedia.mockRejectedValueOnce(
    new FalOutOfCreditError({ isCustomerKey: false }),
  );

  const result = await service.run(
    'video_sfx',
    { maximumCredits: 500, prompt: 'ball', videoId: 'source' },
    ctx,
  );

  expect(result).toMatchObject({ creditsUsed: 0, success: false });
  expect(result.error).toContain('Provider out of credit');
  expect(result.error).not.toContain('unconfirmed');
  expect(credits.releaseReservation).toHaveBeenCalledTimes(1);
});
