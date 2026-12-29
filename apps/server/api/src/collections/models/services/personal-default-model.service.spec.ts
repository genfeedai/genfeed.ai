import {
  type PersonalDefaultModelField,
  PersonalDefaultModelService,
} from '@api/collections/models/services/personal-default-model.service';
import { RetiredModelException } from '@api/helpers/exceptions/retired-model/retired-model.exception';
import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';

const FIELDS: PersonalDefaultModelField[] = [
  'defaultCopywritingModel',
  'defaultImageEditModel',
  'defaultImageModel',
  'defaultImageToVideoModel',
  'defaultMusicModel',
  'defaultRewritingModel',
  'defaultVideoModel',
  'defaultVoiceModel',
];
const member = { organizationId: 'org-1', userId: 'user-1' };

function setup(setting: Record<string, string | null> | null) {
  const prisma = {
    setting: { findFirst: vi.fn().mockResolvedValue(setting) },
  };
  const registration = { validateModelForOrg: vi.fn().mockResolvedValue({}) };
  return {
    prisma,
    registration,
    service: new PersonalDefaultModelService(
      registration as never,
      prisma as never,
    ),
  };
}

describe('PersonalDefaultModelService', () => {
  it.each(FIELDS)('reads %s of the calling member', async (field) => {
    const { prisma, registration, service } = setup({
      [field]: ` x/${field} `,
    });
    await expect(service.find(field, member)).resolves.toBe(`x/${field}`);
    expect(prisma.setting.findFirst.mock.calls[0]?.[0]).toMatchObject({
      select: { [field]: true },
      where: { isDeleted: false, userId: 'user-1' },
    });
    expect(registration.validateModelForOrg).toHaveBeenCalledWith(
      `x/${field}`,
      'org-1',
    );
  });

  it.each([{ organizationId: 'org-1' }, { userId: 'user-1' }])(
    'follows no one without a member and an organization: %o',
    async (scope) => {
      const { service } = setup({ defaultImageModel: 'x/image' });
      await expect(
        service.find('defaultImageModel', scope),
      ).resolves.toBeUndefined();
    },
  );

  it.each([null, { defaultImageModel: null }, { defaultImageModel: ' ' }])(
    'has nothing when %o is saved',
    async (setting) => {
      const { service } = setup(setting);
      await expect(
        service.find('defaultImageModel', member),
      ).resolves.toBeUndefined();
    },
  );

  it.each([new ForbiddenException(), new BadRequestException()])(
    'passes over a model this organization cannot use',
    async (error) => {
      const { registration, service } = setup({ defaultImageModel: 'x/image' });
      registration.validateModelForOrg.mockRejectedValue(error);
      await expect(
        service.find('defaultImageModel', member),
      ).resolves.toBeUndefined();
    },
  );

  it('hands back a saved result for the caller to turn into a model', async () => {
    const { registration, service } = setup({ defaultImageModel: 'choice:hd' });
    registration.validateModelForOrg.mockRejectedValue(
      new BadRequestException(),
    );
    await expect(service.find('defaultImageModel', member)).resolves.toBe(
      'choice:hd',
    );
  });

  it.each([
    Object.create(RetiredModelException.prototype),
    new Error('database is down'),
  ])('reports a retired model and any other failure', async (error) => {
    const { registration, service } = setup({ defaultImageModel: 'x/image' });
    registration.validateModelForOrg.mockRejectedValue(error);
    await expect(service.find('defaultImageModel', member)).rejects.toBe(error);
  });
});
