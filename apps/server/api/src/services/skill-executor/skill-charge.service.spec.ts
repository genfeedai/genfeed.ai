import { ManagedInferenceProvider } from '@api/endpoints/v1/managed-inference/dto/managed-inference-request.dto';
import { createSkillChargeLedger } from '@api/services/skill-executor/skill-charge.fixture';
import { MODEL_KEYS } from '@genfeedai/contracts/constants';

describe('SkillChargeService', () => {
  beforeEach(() => {
    vi.stubEnv('GENFEED_CLOUD', 'true');
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('charges the new image price once another rate is approved in the registry', async () => {
    const approvedRates = { 'fal:fal-ai/flux/dev': { unitPriceUsd: 0.1 } };
    const { charges, skillCharge } = createSkillChargeLedger({ approvedRates });
    const chargeImage = (workloadId: string) =>
      skillCharge.chargeImage(
        {
          brandId: 'brand-1',
          brandVoice: '',
          organizationId: 'org-1',
          platforms: [],
          userId: 'user-1',
          workloadId,
        },
        {
          height: 1000,
          input: { prompt: 'city' },
          model: MODEL_KEYS.FAL_FLUX_DEV,
          provider: ManagedInferenceProvider.FAL,
          usesOwnKey: false,
          width: 1000,
        },
        async () => 'image',
      );

    await chargeImage('run-1');
    approvedRates['fal:fal-ai/flux/dev'] = { unitPriceUsd: 0.2 };
    await chargeImage('run-2');

    expect(charges).toEqual([15, 30]);
  });
});
