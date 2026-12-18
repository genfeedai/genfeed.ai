import { describe, expect, it, vi } from 'vitest';
import { AvatarVideoReferenceService } from './avatar-video-reference.service';

const actor = { organizationId: 'org', brandId: 'brand', userId: 'user' };
const portrait = {
  id: 'portrait',
  organizationId: 'org',
  brandId: 'brand',
  isDeleted: false,
  category: 'IMAGE',
  status: 'UPLOADED',
  mimeType: 'image/png',
};
function setup(row = portrait, authorized = true) {
  const service = new AvatarVideoReferenceService(
    { isAuthorizedMediaDeliveryEnabled: authorized } as never,
    {
      findAvatarImageById: async () => null,
      findOne: async (where: Record<string, unknown>) =>
        Object.entries(where).every(
          ([key, value]) => row[key as keyof typeof row] === value,
        )
          ? row
          : null,
    } as never,
    {
      issueServerPublish: async () =>
        new Map([[portrait.id, 'https://signed.test/portrait']]),
    } as never,
    { resolveCharacterReferences: vi.fn() } as never,
  );
  return (context: typeof actor = actor, explicit = true, url?: string) =>
    service.resolvePhotoUrl(
      { text: 'test', photoIngredientId: explicit ? portrait.id : undefined },
      context,
      portrait.id,
      url,
    );
}

describe('Library portrait admission', () => {
  it.each(['UPLOADED', 'GENERATED', 'VALIDATED'])(
    'publishes the selected %s image as a signed reference',
    async (status) => {
      await expect(setup({ ...portrait, status })()).resolves.toBe(
        'https://signed.test/portrait',
      );
    },
  );
  it.each([
    { organizationId: 'foreign' },
    { brandId: 'other' },
    { isDeleted: true },
    { category: 'VIDEO' },
    { status: 'FAILED' },
    { status: 'PROCESSING' },
    { status: 'REJECTED' },
  ])('refuses unavailable images %o', async (patch) => {
    await expect(setup({ ...portrait, ...patch })()).rejects.toThrow();
  });
  it('requires brand scope for an explicit Library image', async () => {
    await expect(setup()({ ...actor, brandId: '' })).rejects.toThrow();
  });
  it('rejects a URL that would bypass the explicit image selection', async () => {
    await expect(
      setup(portrait, false)(actor, true, 'https://other.test/photo'),
    ).rejects.toThrow('Choose only one portrait source');
  });
  it('does not treat a saved default as an explicit Library selection', async () => {
    await expect(setup()(actor, false)).rejects.toThrow();
  });
  it('never invents an avatar URL when a Library image has no media', async () => {
    await expect(setup(portrait, false)()).rejects.toThrow();
  });
});
