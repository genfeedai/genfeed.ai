import { VoyagerOrgModelsService } from '@api/collections/organization-settings/services/voyager-org-models.service';
import type { VoyagerService } from '@api/services/integrations/voyager/voyager.service';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { ByokProvider } from '@genfeedai/contracts';
import type { LoggerService } from '@libs/logger/logger.service';
import { describe, expect, it, vi } from 'vitest';

const ORG = 'org_1';
const ROWS = [
  { endpoint: 'seedance-2.0', key: 'voyager/seedance-2.0' },
  { endpoint: 'veo-3.1', key: 'voyager/veo-3.1' },
];

function fixture(
  setting: { disabledModelKeys: string[]; enabledModelKeys: string[] } | null,
  available: string[] | Error,
) {
  const update = vi.fn().mockResolvedValue({});
  const prisma = {
    model: { findMany: vi.fn().mockResolvedValue(ROWS) },
    organizationSetting: {
      findFirst: vi.fn().mockResolvedValue(setting && { ...setting, id: 's1' }),
      update,
    },
  };
  const voyager = {
    listAvailableModelIds:
      available instanceof Error
        ? vi.fn().mockRejectedValue(available)
        : vi.fn().mockResolvedValue(available),
  };
  const logger = { warn: vi.fn() };
  const service = new VoyagerOrgModelsService(
    prisma as unknown as PrismaService,
    voyager as unknown as VoyagerService,
    logger as unknown as LoggerService,
  );
  return { logger, service, update };
}

describe('VoyagerOrgModelsService', () => {
  it('opts in only the models the key can run, keeping other opt-ins', async () => {
    const { service, update } = fixture(
      { disabledModelKeys: [], enabledModelKeys: ['other/model'] },
      ['seedance-2.0'],
    );

    await service.enableForKey(ORG, 'org-key');

    expect(update).toHaveBeenCalledWith({
      data: {
        disabledModelKeys: [],
        enabledModelKeys: ['other/model', 'voyager/seedance-2.0'],
      },
      where: { id: 's1', organizationId: ORG },
    });
  });

  it('drops a model the key can no longer run', async () => {
    const { service, update } = fixture(
      {
        disabledModelKeys: [],
        enabledModelKeys: ['voyager/seedance-2.0', 'voyager/veo-3.1'],
      },
      ['seedance-2.0'],
    );

    await service.enableForKey(ORG, 'org-key');

    expect(update.mock.calls[0][0].data.enabledModelKeys).toEqual([
      'voyager/seedance-2.0',
    ]);
  });

  it('writes nothing and does not throw when the model list cannot be read', async () => {
    const { logger, service, update } = fixture(
      { disabledModelKeys: [], enabledModelKeys: [] },
      new Error('Voyager rejected the organization API key'),
    );

    await expect(service.enableForKey(ORG, 'bad')).resolves.toBeUndefined();

    expect(update).not.toHaveBeenCalled();
    expect(logger.warn).toHaveBeenCalledOnce();
    expect(JSON.stringify(logger.warn.mock.calls)).not.toContain('bad');
  });

  it('opts out every Voyager model on removal', async () => {
    const { service, update } = fixture(
      {
        disabledModelKeys: [],
        enabledModelKeys: ['other/model', 'voyager/veo-3.1'],
      },
      [],
    );

    await service.disableAll(ORG);

    expect(update.mock.calls[0][0].data.enabledModelKeys).toEqual([
      'other/model',
    ]);
  });

  it('skips an organization without a settings row', async () => {
    const { service, update } = fixture(null, ['seedance-2.0']);

    await service.enableForKey(ORG, 'org-key');

    expect(update).not.toHaveBeenCalled();
  });

  it('changes nothing for a key of another provider', async () => {
    const { service, update } = fixture(
      { disabledModelKeys: [], enabledModelKeys: [] },
      ['seedance-2.0'],
    );

    await service.onKeySaved(ORG, ByokProvider.OPENAI, 'sk-test');
    await service.onKeyRemoved(ORG, ByokProvider.OPENAI);

    expect(update).not.toHaveBeenCalled();
  });

  it('acts on a Voyager key save and removal', async () => {
    const { service, update } = fixture(
      { disabledModelKeys: [], enabledModelKeys: [] },
      ['seedance-2.0'],
    );

    await service.onKeySaved(ORG, ByokProvider.VOYAGER, 'org-key');
    await service.onKeyRemoved(ORG, ByokProvider.VOYAGER);

    expect(update).toHaveBeenCalledTimes(2);
  });
});
