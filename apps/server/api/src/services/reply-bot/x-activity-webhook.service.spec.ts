import { createHmac } from 'node:crypto';
import { XActivityWebhookService } from '@api/services/reply-bot/x-activity-webhook.service';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const PAYLOAD = {
  for_user_id: 'brand-x-id',
  tweet_create_events: ['comment-1', 'comment-2'].map((id) => ({
    id_str: id,
    in_reply_to_status_id_str: 'parent-1',
    text: 'Thanks for this!',
    user: { id_str: 'reader-1', screen_name: 'reader' },
  })),
};

describe('X activity webhook Messages admission', () => {
  const config = { get: vi.fn() };
  const logger = { log: vi.fn(), warn: vi.fn() };
  const prisma = { credential: { findFirst: vi.fn() } };
  const processor = { enqueue: vi.fn() };
  const access = { canStartWork: vi.fn() };
  const xMentions = { recordDelivery: vi.fn() };
  let service: XActivityWebhookService;

  beforeEach(() => {
    vi.resetAllMocks();
    config.get.mockReturnValue('true');
    prisma.credential.findFirst.mockResolvedValue({
      id: 'credential-1',
      organizationId: 'resolved-org',
      brandId: 'resolved-brand',
    });
    access.canStartWork.mockResolvedValue(true);
    processor.enqueue.mockResolvedValue(undefined);
    service = new XActivityWebhookService(
      config as never,
      logger as never,
      prisma as never,
      processor as never,
      access as never,
      xMentions as never,
    );
  });

  it('counts disabled or unavailable tenants as ignored without queueing replies', async () => {
    access.canStartWork.mockResolvedValue(false);
    await expect(service.handleEventPayload(PAYLOAD)).resolves.toEqual({
      enqueued: 0,
      ignored: 2,
      mode: 'live',
    });
    expect(access.canStartWork).toHaveBeenCalledTimes(2);
    expect(access.canStartWork).toHaveBeenCalledWith(
      'resolved-org',
      'messages',
    );
    expect(processor.enqueue).not.toHaveBeenCalled();
  });

  it('queues eligible replies under the server-resolved organization and brand', async () => {
    await expect(service.handleEventPayload(PAYLOAD)).resolves.toEqual({
      enqueued: 2,
      ignored: 0,
      mode: 'live',
    });
    expect(access.canStartWork).toHaveBeenCalledTimes(2);
    expect(access.canStartWork).toHaveBeenCalledWith(
      'resolved-org',
      'messages',
    );
    expect(processor.enqueue).toHaveBeenCalledTimes(2);
    expect(processor.enqueue).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        brandId: 'resolved-brand',
        credentialId: 'credential-1',
        organizationId: 'resolved-org',
        commentId: 'comment-1',
        source: 'xaa',
      }),
    );
  });

  it('counts a delivered mention and never queues it as a reply', async () => {
    await expect(
      service.handleEventPayload({
        ...PAYLOAD,
        data: { event_type: 'post.mention.create', payload: { id: '1' } },
      }),
    ).resolves.toEqual({ enqueued: 0, ignored: 1, mode: 'live' });
    expect(xMentions.recordDelivery).toHaveBeenCalledOnce();
    expect(processor.enqueue).not.toHaveBeenCalled();
  });

  it.each([
    { enqueued: 1, ignored: 0, isStarted: true },
    { enqueued: 0, ignored: 1, isStarted: false },
  ])(
    'reports whether a mention started work: $isStarted',
    async ({ isStarted, ...counts }) => {
      const mention = { data: { event_type: 'post.mention.create' } };
      const handler = vi.fn().mockResolvedValue(isStarted);
      xMentions.recordDelivery.mockResolvedValue(true);
      service.bindMentionHandler(handler);
      await expect(service.handleEventPayload(mention)).resolves.toEqual({
        ...counts,
        mode: 'live',
      });
      expect(handler).toHaveBeenCalledExactlyOnceWith(mention);
    },
  );

  it('starts nothing for a mention over the monthly limit', async () => {
    const handler = vi.fn().mockResolvedValue(true);
    xMentions.recordDelivery.mockResolvedValue(false);
    service.bindMentionHandler(handler);
    await expect(
      service.handleEventPayload({
        data: { event_type: 'post.mention.create' },
      }),
    ).resolves.toEqual({ enqueued: 0, ignored: 1, mode: 'live' });
    expect(handler).not.toHaveBeenCalled();
  });

  it('fails the delivery when the mention could not be handled', async () => {
    const error = new Error('Database unavailable');
    xMentions.recordDelivery.mockResolvedValue(true);
    service.bindMentionHandler(() => Promise.reject(error));
    await expect(
      service.handleEventPayload({
        data: { event_type: 'post.mention.create' },
      }),
    ).rejects.toBe(error);
  });

  it('does not count a reply delivery as a mention', async () => {
    await service.handleEventPayload(PAYLOAD);
    expect(xMentions.recordDelivery).not.toHaveBeenCalled();
  });

  it('fails the delivery when the mention could not be counted', async () => {
    const error = new Error('Database unavailable');
    xMentions.recordDelivery.mockRejectedValue(error);
    await expect(
      service.handleEventPayload({
        data: { event_type: 'post.mention.create' },
      }),
    ).rejects.toBe(error);
  });

  it('rechecks access between candidates and ignores later work after revocation', async () => {
    access.canStartWork
      .mockResolvedValueOnce(true)
      .mockResolvedValueOnce(false);
    await expect(service.handleEventPayload(PAYLOAD)).resolves.toEqual({
      enqueued: 1,
      ignored: 1,
      mode: 'live',
    });
    expect(processor.enqueue).toHaveBeenCalledOnce();
  });

  it('does no lookup or admission when webhook intake is globally disabled', async () => {
    config.get.mockReturnValue('false');
    await expect(service.handleEventPayload(PAYLOAD)).resolves.toEqual({
      enqueued: 0,
      ignored: 0,
      mode: 'disabled',
    });
    expect(prisma.credential.findFirst).not.toHaveBeenCalled();
    expect(access.canStartWork).not.toHaveBeenCalled();
    expect(processor.enqueue).not.toHaveBeenCalled();
  });

  it('ignores candidates without a resolved credential without checking another tenant', async () => {
    prisma.credential.findFirst.mockResolvedValue(null);
    await expect(service.handleEventPayload(PAYLOAD)).resolves.toEqual({
      enqueued: 0,
      ignored: 2,
      mode: 'live',
    });
    expect(access.canStartWork).not.toHaveBeenCalled();
    expect(processor.enqueue).not.toHaveBeenCalled();
  });

  it('propagates unexpected queue failures instead of recording them as ignored', async () => {
    const error = new Error('Queue unavailable');
    processor.enqueue.mockRejectedValue(error);
    await expect(service.handleEventPayload(PAYLOAD)).rejects.toBe(error);
    expect(processor.enqueue).toHaveBeenCalledOnce();
  });

  describe('receiveEvent signature gate', () => {
    const secret = 'consumer-secret';
    const rawBody = Buffer.from(JSON.stringify(PAYLOAD));
    const signature = `sha256=${createHmac('sha256', secret)
      .update(rawBody)
      .digest('base64')}`;

    beforeEach(() => {
      config.get.mockImplementation((key: string) =>
        key === 'X_WEBHOOK_CONSUMER_SECRET' ? secret : 'true',
      );
    });

    it('enqueues replies for a correctly signed delivery', async () => {
      await expect(
        service.receiveEvent(rawBody, signature),
      ).resolves.toMatchObject({ enqueued: 2, mode: 'live' });
    });

    it('rejects a forged delivery without enqueueing anything', async () => {
      await expect(
        service.receiveEvent(rawBody, 'sha256=forged'),
      ).rejects.toThrow('Invalid webhook signature');
      await expect(service.receiveEvent(rawBody, undefined)).rejects.toThrow(
        'Invalid webhook signature',
      );
      expect(processor.enqueue).not.toHaveBeenCalled();
    });

    it('rejects a body that was parsed before verification', async () => {
      await expect(service.receiveEvent(PAYLOAD, signature)).rejects.toThrow(
        'Raw webhook body is required',
      );
    });

    it('fails closed when the consumer secret is not configured', async () => {
      config.get.mockImplementation((key: string) =>
        key === 'X_ACTIVITY_WEBHOOK_ENABLED' ? 'true' : undefined,
      );
      await expect(service.receiveEvent(rawBody, signature)).rejects.toThrow(
        'consumer secret is not configured',
      );
      expect(processor.enqueue).not.toHaveBeenCalled();
    });

    it('stays a no-op without checking the signature when disabled', async () => {
      config.get.mockReturnValue('false');
      await expect(service.receiveEvent(rawBody, undefined)).resolves.toEqual({
        enqueued: 0,
        ignored: 0,
        mode: 'disabled',
      });
    });
  });
});

describe('X activity webhook challenge handshake', () => {
  const secret = 'consumer-secret';
  const config = {
    get: (key: string) =>
      key === 'X_ACTIVITY_WEBHOOK_ENABLED' ? 'true' : secret,
  };
  const service = new XActivityWebhookService(
    config as never,
    { log: vi.fn(), warn: vi.fn() } as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
  );

  it('signs the challenge token X sends', () => {
    const token = Buffer.from('fake challenge ?>~ token').toString('base64');

    expect(service.handleCrcChallenge(token)).toEqual({
      response_token: `sha256=${createHmac('sha256', secret)
        .update(token)
        .digest('base64')}`,
    });
  });

  it('signs challenge tokens only, never an event body', () => {
    const event = JSON.stringify(PAYLOAD);

    expect(() => service.handleCrcChallenge(event)).toThrow(
      'crc_token is not a challenge token',
    );
  });
});
