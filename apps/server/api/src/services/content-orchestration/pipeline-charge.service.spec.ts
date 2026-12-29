import { createPipelineChargeLedger } from '@api/services/content-orchestration/pipeline-charge.fixture';
import { ActivitySource, ModelProvider } from '@genfeedai/contracts';
import { MODEL_KEYS } from '@genfeedai/contracts/constants';

describe('PipelineChargeService', () => {
  beforeEach(() => {
    vi.stubEnv('GENFEED_CLOUD', 'true');
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('charges the new step price once another rate is approved in the registry', async () => {
    const approvedRates = { 'fal:fal-ai/flux/dev': { unitPriceUsd: 0.1 } };
    const { charges, pipelineCharge } = createPipelineChargeLedger({
      approvedRates,
    });
    const chargeImage = (workloadId: string) =>
      pipelineCharge.chargeModel(
        { organizationId: 'org-1', userId: 'user-1', workloadId },
        {
          description: 'Image generation',
          model: MODEL_KEYS.FAL_FLUX_DEV,
          provider: ModelProvider.FAL,
          size: { height: 1000, width: 1000 },
          source: ActivitySource.IMAGE_GENERATION,
          usesOwnKey: false,
        },
        async () => 'image',
      );

    await chargeImage('step-1');
    approvedRates['fal:fal-ai/flux/dev'] = { unitPriceUsd: 0.2 };
    await chargeImage('step-2');

    expect(charges).toEqual([15, 30]);
  });
});
