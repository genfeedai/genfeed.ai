import { AdBulkUploadWorkflowService } from '@api/collections/workflows/services/ad-bulk-upload-workflow.service';
import { EncryptionUtil } from '@libs/utils/encryption/encryption.util';
import { describe, expect, it, vi } from 'vitest';

const OWN_ORG = 'cmorganization000000000000001';
const OTHER_ORG = 'cmorganization000000000000002';
const OWN_CREDENTIAL = 'cmcredential000000000000001';
const OTHER_CREDENTIAL = 'cmcredential000000000000002';

function build() {
  const rows = [
    {
      accessToken: EncryptionUtil.encrypt('own-token'),
      id: OWN_CREDENTIAL,
      organizationId: OWN_ORG,
    },
    {
      accessToken: EncryptionUtil.encrypt('other-token'),
      id: OTHER_CREDENTIAL,
      organizationId: OTHER_ORG,
    },
  ];
  const credentials = {
    findOneSelect: async (where: { id: string; organizationId: string }) =>
      rows.find(
        (row) =>
          row.id === where.id && row.organizationId === where.organizationId,
      ) ?? null,
  };
  const uploads: Array<{ token: string }> = [];
  const metaAds = {
    uploadAdImage: async (token: string) => {
      uploads.push({ token });
      return { hash: 'hash-1', url: 'https://example.com/a.png' };
    },
  };
  const service = new AdBulkUploadWorkflowService(
    {} as never,
    {} as never,
    credentials as never,
    metaAds as never,
    {} as never,
    { error: vi.fn(), log: vi.fn() } as never,
  );

  return { service, uploads };
}

const mediaItem = (credentialId: string) => ({
  item: {
    jobId: 'job-1',
    mediaType: 'image',
    organizationId: OWN_ORG,
    request: {
      adAccountId: 'act_1',
      adSetId: 'adset_1',
      bodyCopies: ['b'],
      campaignId: 'camp_1',
      creativeSource: 'manual-upload',
      credentialId,
      headlines: ['h'],
      images: ['https://example.com/a.png'],
      jobId: 'job-1',
      linkUrl: 'https://example.com',
      organizationId: OWN_ORG,
      videos: [],
    },
    sourceUrl: 'https://example.com/a.png',
  },
});

describe('AdBulkUploadWorkflowService credentials', () => {
  it('uploads with a credential of the organization', async () => {
    const { service, uploads } = build();

    await expect(
      service.uploadMedia(OWN_ORG, mediaItem(OWN_CREDENTIAL)),
    ).resolves.toMatchObject({ mediaRef: 'hash-1' });
    expect(uploads).toEqual([{ token: 'own-token' }]);
  });

  it('refuses a credential of another organization and uploads nothing', async () => {
    const { service, uploads } = build();

    await expect(
      service.uploadMedia(OWN_ORG, mediaItem(OTHER_CREDENTIAL)),
    ).rejects.toThrow(/is unavailable/);
    expect(uploads).toEqual([]);
  });
});
