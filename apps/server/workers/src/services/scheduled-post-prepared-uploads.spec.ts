import type { PostEntity } from '@api/collections/posts/entities/post.entity';
import { PublishErrorKind } from '@genfeedai/contracts';
import { PublishError } from '@genfeedai/contracts/interfaces';
import { createMockLogger } from '@libs/logger/logger.mock';
import { loadScheduledActionPost } from '@workers/services/scheduled-post-action-load.util';
import type { PreparedPostDelivery } from '@workers/services/scheduled-post-delivery.types';
import {
  completePreparedUpload,
  reservePreparedUpload,
  takePreparedUpload,
} from '@workers/services/scheduled-post-prepared-upload.util';
import { ScheduledPostPreparedUploads } from '@workers/services/scheduled-post-prepared-uploads';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@workers/services/scheduled-post-action-load.util', () => ({
  loadScheduledActionPost: vi.fn(),
}));
vi.mock('@workers/services/scheduled-post-prepared-upload.util', () => ({
  completePreparedUpload: vi.fn(),
  failPreparedUpload: vi.fn(),
  preparedUploadInputDigest: vi.fn(() => 'digest'),
  reservePreparedUpload: vi.fn(),
  takePreparedUpload: vi.fn(),
}));

const UPLOAD = {
  expiresAt: new Date('2026-12-18T10:10:00.000Z'),
  providerUploadId: 'container-1',
};
const ACCEPTED = { externalId: 'media-1', success: true };
const POST = {
  brandId: 'brand-1',
  credentialId: 'credential-1',
  id: 'post-1',
  organizationId: 'org-1',
  platform: 'instagram',
  userId: 'user-1',
} as unknown as PostEntity;

describe('ScheduledPostPreparedUploads', () => {
  const publisher = {
    prepareUpload: vi.fn(),
    publish: vi.fn(),
    publishPrepared: vi.fn(),
  };
  const delivery = {
    context: {},
    publisher,
  } as unknown as PreparedPostDelivery;
  const gates = {
    checkContent: vi.fn(),
    loadResources: vi.fn(),
    prepare: vi.fn(),
  };
  const uploads = new ScheduledPostPreparedUploads(
    {} as never,
    createMockLogger(),
    {} as never,
    gates as never,
  );

  beforeEach(() => {
    vi.mocked(loadScheduledActionPost).mockResolvedValue(POST as never);
    vi.mocked(reservePreparedUpload).mockResolvedValue({} as never);
    vi.mocked(completePreparedUpload).mockResolvedValue(true);
    vi.mocked(takePreparedUpload).mockResolvedValue(UPLOAD);
    gates.loadResources.mockResolvedValue({ ok: true, value: {} });
    gates.prepare.mockResolvedValue({ ok: true, value: delivery });
    gates.checkContent.mockResolvedValue(null);
    publisher.prepareUpload.mockReset().mockResolvedValue(UPLOAD);
    publisher.publish.mockReset().mockResolvedValue(ACCEPTED);
    publisher.publishPrepared.mockReset();
  });

  const publish = () =>
    uploads.publish(
      POST,
      delivery,
      { attemptToken: 'attempt-1', receiptId: 'receipt-1' },
      'spec',
    );

  it('does not send a file again after the provider rejected it', async () => {
    const rejection = new PublishError(
      PublishErrorKind.CONTENT_REJECTED,
      'Graph said no (code 100)',
    );
    publisher.publishPrepared.mockRejectedValue(rejection);

    await expect(publish()).rejects.toBe(rejection);
    expect(publisher.publish).not.toHaveBeenCalled();
  });

  it('does not send a file again after a refusal without a reason', async () => {
    const refusal = new PublishError(
      PublishErrorKind.PROVIDER_REFUSED,
      'Graph said no (code -1, subcode 2207085)',
    );
    publisher.publishPrepared.mockRejectedValue(refusal);

    await expect(publish()).rejects.toBe(refusal);
    expect(publisher.publish).not.toHaveBeenCalled();
  });

  it('uploads again when only the prepared container was refused', async () => {
    publisher.publishPrepared.mockRejectedValue(
      new PublishError(PublishErrorKind.RETRY_LATER, 'container expired'),
    );

    await expect(publish()).resolves.toEqual(ACCEPTED);
  });

  it('uploads media ahead once it passes the delivery checks', async () => {
    await expect(
      uploads.prepare({ id: 'post-1', organizationId: 'org-1' }),
    ).resolves.toBe(true);
    expect(publisher.prepareUpload).toHaveBeenCalled();
  });

  it('never uploads media the delivery would refuse', async () => {
    gates.checkContent.mockResolvedValue({ success: false });

    await expect(
      uploads.prepare({ id: 'post-1', organizationId: 'org-1' }),
    ).resolves.toBe(false);
    expect(publisher.prepareUpload).not.toHaveBeenCalled();
  });
});
