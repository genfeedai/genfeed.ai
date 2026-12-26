import {
  collectionDocument,
  resourceDocument,
} from '@services/__mocks__/http.mock';
import { installFakeHttpRoutes } from '@services/__mocks__/http-routes.fake';
import { ModelsService } from '@services/ai/models.service';
import { describe, expect, it } from 'vitest';

const service = new ModelsService('models-token');

describe('ModelsService', () => {
  it('reads the provider contracts of one model', async () => {
    const contracts = { contracts: [{ provider: 'fal' }] };
    installFakeHttpRoutes(service, {
      'GET /model-1/provider-contracts': contracts,
    });

    expect(await service.getProviderContracts('model-1')).toEqual(contracts);
  });

  it('lists the retired models that match a filter', async () => {
    installFakeHttpRoutes(service, {
      'GET /retired?category=image': collectionDocument([
        { id: 'model-1', label: 'Old model' },
      ]),
    });

    const retired = await service.findRetired({ category: 'image' });

    expect(retired.map((model) => [model.id, model.label])).toEqual([
      ['model-1', 'Old model'],
    ]);
  });

  it('approves a registry model together with its edits', async () => {
    const http = installFakeHttpRoutes(service, {
      'PATCH /model-1': resourceDocument({ label: 'Renamed' }),
    });

    await service.approveRegistryModel('model-1', { label: 'Renamed' });

    expect(http.bodies['PATCH /model-1']).toEqual([
      { label: 'Renamed', reviewStatus: 'approved' },
    ]);
  });

  it('rejects a registry model, with a reason only when one is given', async () => {
    const http = installFakeHttpRoutes(service, {
      'PATCH /model-1': resourceDocument({ label: 'Rejected' }),
    });

    await service.rejectRegistryModel('model-1', 'Duplicate');
    await service.rejectRegistryModel('model-1');

    expect(http.bodies['PATCH /model-1']).toEqual([
      { reason: 'Duplicate', reviewStatus: 'rejected' },
      { reviewStatus: 'rejected' },
    ]);
  });
});
