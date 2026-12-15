import { OnboardingTextCreditsService } from '@api/endpoints/onboarding/services/onboarding-text-credits.service';
import { testTextTaskModel } from '@api/services/text-task-model/text-task-model.fixture';
import { ActivitySource } from '@genfeedai/contracts';

describe('OnboardingTextCreditsService', () => {
  const identity = {
    brandId: 'brand_1',
    organizationId: 'org_1',
    userId: 'user_1',
  };
  const credits = {
    checkOrganizationCreditsAvailable: vi.fn(),
    getOrganizationCreditsBalance: vi.fn(),
  };
  const queue = { queueDeduction: vi.fn() };
  const models = { findOne: vi.fn() };
  let service: OnboardingTextCreditsService;

  beforeEach(() => {
    vi.clearAllMocks();
    models.findOne.mockResolvedValue({ cost: 3, pricingType: 'flat' });
    credits.checkOrganizationCreditsAvailable.mockResolvedValue(true);
    credits.getOrganizationCreditsBalance.mockResolvedValue(0);
    service = new OnboardingTextCreditsService(
      credits as never,
      queue as never,
      models as never,
      testTextTaskModel(),
    );
  });

  it('queues the model minimum once per paid call under the request key', async () => {
    const amount = await service.charge({
      identity,
      model: 'writer/model',
      paidCalls: 2,
      requestKey: 'key_1',
    });

    expect(amount).toBe(6);
    expect(queue.queueDeduction).toHaveBeenCalledWith(
      expect.objectContaining({
        amount: 6,
        brandId: 'brand_1',
        idempotencyKey: 'onboarding-draft:key_1',
        organizationId: 'org_1',
        source: ActivitySource.POST_GENERATION,
        type: 'deduct-credits',
        userId: 'user_1',
      }),
    );
  });

  it('charges nothing when no provider call was made', async () => {
    const amount = await service.charge({
      identity,
      model: 'writer/model',
      paidCalls: 0,
      requestKey: 'key_1',
    });

    expect(amount).toBe(0);
  });

  it('charges nothing for a model the registry does not price', async () => {
    models.findOne.mockResolvedValue(null);

    const amount = await service.charge({
      identity,
      model: 'unknown/model',
      paidCalls: 1,
      requestKey: 'key_1',
    });

    expect(amount).toBe(0);
  });

  it('refuses a draft when the wallet is empty', async () => {
    credits.checkOrganizationCreditsAvailable.mockResolvedValue(false);

    await expect(
      service.assertAvailable(identity, 'linkedin'),
    ).rejects.toMatchObject({
      status: 402,
    });
  });

  it('lets a draft through when the wallet can pay', async () => {
    await expect(
      service.assertAvailable(identity, 'linkedin'),
    ).resolves.toBeUndefined();
  });
});
