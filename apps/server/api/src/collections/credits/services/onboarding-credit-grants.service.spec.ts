import {
  CLAIM_BONUS_REFERENCE_TYPE,
  RETURN_REFERENCE_TYPE,
  WITHDRAWAL_REFERENCE_TYPE,
} from '@api/collections/credits/services/credit-payment-reversal.service';
import { CreditsUtilsService } from '@api/collections/credits/services/credits.utils.service';
import { OnboardingCreditGrantsService } from '@api/collections/credits/services/onboarding-credit-grants.service';
import { SignupGrantEligibilityService } from '@api/collections/credits/services/signup-grant-eligibility.service';
import { OrganizationSettingsService } from '@api/collections/organization-settings/services/organization-settings.service';
import {
  type PrismaTransactionClient,
  TransactionUtil,
} from '@api/helpers/utils/transaction/transaction.util';
import * as deployment from '@genfeedai/config';
import {
  type IOnboardingJourneyMissionState,
  ONBOARDING_JOURNEY_MISSIONS,
} from '@genfeedai/contracts/types';
import { createMockLogger } from '@libs/logger/logger.mock';
import { asPrismaService } from '@libs/prisma/prisma.mock';

// A transactional snapshot model exercises lost-update retries and rollback without
// letting mock writes leak out of an aborted transaction.
describe('OnboardingCreditGrantsService', () => {
  let missions: IOnboardingJourneyMissionState[];
  let balance: number;
  let revision: number;
  let ledger: string[];
  let failUpdate: boolean;
  const organization = {
    id: 'org',
    userId: 'user',
    billingAccountId: 'billing',
  };
  const historicalGift = vi.fn();
  const findOrganization = vi.fn();
  const userFindFirst = vi.fn();
  const sessionFindFirst = vi.fn();
  const countGrants = vi.fn();
  const effects = vi.fn();
  const isNeverPaid = vi.fn<() => Promise<boolean>>();
  const grants = vi.fn(
    async (
      input: { creditsToAdd: number; options: { idempotencyKey: string } },
      tx: PrismaTransactionClient,
    ) => {
      const state = tx as unknown as { balance: number; ledger: string[] };
      const wasApplied = !state.ledger.includes(input.options.idempotencyKey);
      const currentBalance = state.balance;
      if (wasApplied) {
        state.balance += input.creditsToAdd;
        state.ledger.push(input.options.idempotencyKey);
      }
      return { currentBalance, newBalance: state.balance, wasApplied };
    },
  );
  let reversalMoves: { referenceId: string; referenceType: string }[] = [];
  const transaction = vi.fn(
    async (operation: (tx: PrismaTransactionClient) => Promise<unknown>) => {
      const startRevision = revision;
      const state = {
        balance,
        ledger: [...ledger],
        missions: structuredClone(missions),
      };
      const tx = Object.assign(state, {
        organization: { findFirst: findOrganization },
        creditTransaction: {
          findFirst: historicalGift,
          findMany: async () => reversalMoves,
          count: countGrants,
        },
        user: { findFirst: userFindFirst },
        session: { findFirst: sessionFindFirst },
        organizationSetting: {
          findFirst: async () => ({
            id: 'settings',
            onboardingJourneyMissions: state.missions,
          }),
          update: async ({
            data,
          }: {
            data: {
              onboardingJourneyMissions: IOnboardingJourneyMissionState[];
            };
          }) => {
            if (failUpdate) throw new Error('settings failure');
            state.missions = data.onboardingJourneyMissions;
          },
        },
      });
      const result = await operation(tx as unknown as PrismaTransactionClient);
      if (startRevision !== revision) throw { code: 'P2034' };
      balance = state.balance;
      ledger = state.ledger;
      missions = state.missions;
      revision += 1;
      return result;
    },
  );
  const service = new OnboardingCreditGrantsService(
    { runInTransaction: transaction } as unknown as TransactionUtil,
    {
      normalizeJourneyState:
        OrganizationSettingsService.prototype.normalizeJourneyState,
    } as OrganizationSettingsService,
    {
      addPromotionalCreditsInTransaction: grants,
      isNeverPaid,
      publishCreditAddition: effects,
    } as unknown as CreditsUtilsService,
  );
  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(deployment, 'isSelfHostedDeployment').mockReturnValue(false);
    vi.spyOn(deployment, 'usesMeteredCredits').mockReturnValue(true);
    missions = OrganizationSettingsService.prototype.normalizeJourneyState();
    balance = 0;
    revision = 0;
    ledger = [];
    failUpdate = false;
    isNeverPaid.mockResolvedValue(false);
    historicalGift.mockResolvedValue(null);
    userFindFirst.mockResolvedValue({
      email: 'verified@example.com',
      emailVerified: true,
    });
    sessionFindFirst.mockResolvedValue(null);
    countGrants.mockResolvedValue(0);
    findOrganization.mockResolvedValue(organization);
  });
  afterEach(() => vi.restoreAllMocks());
  it('grants each mission once across concurrent retries and retains provenance', async () => {
    await Promise.all([
      service.completeMissions('org', ['complete_company_info'], 'user'),
      service.completeMissions('org', ['complete_company_info'], 'user'),
    ]);
    await service.completeMissions('org', ['complete_company_info'], 'user');
    expect(balance).toBe(25);
    expect(ledger).toHaveLength(1);
    expect(grants).toHaveBeenCalledWith(
      expect.objectContaining({
        source: 'onboarding-journey',
        options: expect.objectContaining({
          actorUserId: 'user',
          referenceId: 'complete_company_info',
          metadata: expect.objectContaining({
            kind: 'promotional',
            missionId: 'complete_company_info',
          }),
        }),
      }),
      expect.anything(),
    );
  });
  it('uses the durable mission key even if a claim flag was reset', async () => {
    await service.completeMissions('org', ['complete_company_info']);
    const completedMission = missions.find(
      (mission) => mission.id === 'complete_company_info',
    );
    if (!completedMission) throw new Error('Missing mission fixture');
    completedMission.rewardClaimed = false;
    await service.completeMissions('org', []);
    expect(balance).toBe(25);
    expect(ledger).toHaveLength(1);
  });
  it('does not duplicate credits when post-commit effects fail and callers retry', async () => {
    effects.mockRejectedValueOnce(new Error('cache unavailable'));
    await expect(
      service.completeMissions('org', ['complete_company_info']),
    ).rejects.toThrow('cache unavailable');
    await service.completeMissions('org', ['complete_company_info']);
    expect(balance).toBe(25);
    expect(ledger).toHaveLength(1);
    expect(effects).toHaveBeenCalledTimes(2);
  });
  it('merges different concurrent missions from fresh state', async () => {
    await Promise.all([
      service.completeMissions('org', ['complete_company_info']),
      service.completeMissions('org', ['publish_first_post']),
    ]);
    expect(missions.filter((m) => m.rewardClaimed)).toHaveLength(2);
    expect(ledger).toHaveLength(2);
  });
  it('rolls ledger and balance back when storing claims fails', async () => {
    failUpdate = true;
    await expect(
      service.completeMissions('org', ['complete_company_info']),
    ).rejects.toThrow('settings failure');
    expect(balance).toBe(0);
    expect(ledger).toEqual([]);
    expect(missions.some((m) => m.rewardClaimed)).toBe(false);
    expect(effects).not.toHaveBeenCalled();
  });
  it('retries serialization failures with serializable isolation', async () => {
    transaction.mockRejectedValueOnce({ code: 'P2034' });
    await service.completeMissions('org', ['complete_company_info']);
    expect(transaction).toHaveBeenCalledTimes(2);
    expect(transaction).toHaveBeenCalledWith(
      expect.any(Function),
      expect.objectContaining({ isolationLevel: 'Serializable' }),
    );
    expect(balance).toBe(25);
  });
  it.each(['40001', '40P01'])(
    'retries raw SQL transaction conflicts with SQLSTATE %s',
    async (sqlState) => {
      transaction.mockRejectedValueOnce({
        code: 'P2010',
        meta: { code: sqlState },
      });
      await service.completeMissions('org', ['complete_company_info']);
      expect(transaction).toHaveBeenCalledTimes(2);
      expect(balance).toBe(25);
      expect(ledger).toHaveLength(1);
    },
  );
  it.each(['40001', '40P01'])(
    'retries Prisma 7 adapter-pg conflicts with originalCode %s',
    async (originalCode) => {
      transaction.mockRejectedValueOnce({
        code: 'P2010',
        meta: {
          driverAdapterError: Object.assign(new Error('DriverAdapterError'), {
            cause: {
              originalCode,
              originalMessage:
                'could not serialize access due to concurrent update',
              kind: 'TransactionWriteConflict',
            },
          }),
        },
      });
      await service.completeMissions('org', ['complete_company_info']);
      expect(transaction).toHaveBeenCalledTimes(2);
      expect(balance).toBe(25);
      expect(ledger).toHaveLength(1);
    },
  );
  it.each([
    { code: 'P2010', meta: { code: '23505' } },
    {
      code: 'P2010',
      meta: { driverAdapterError: { cause: { originalCode: '23505' } } },
    },
    {
      code: 'P2010',
      meta: { driverAdapterError: { cause: { originalCode: 40001 } } },
    },
    { code: 'P2010', meta: { driverAdapterError: { cause: null } } },
    { code: 'P2010', meta: { driverAdapterError: null } },
    { code: 'P2010', meta: { code: 40001 } },
    { code: 'P2010', meta: null },
    { code: 'P2010', meta: '40001' },
    { code: 'P2010' },
    { code: 'P2002', meta: { code: '40001' } },
    '40001',
    null,
  ])('does not retry unrelated or malformed errors: %j', async (error) => {
    transaction.mockRejectedValueOnce(error);
    await expect(
      service.completeMissions('org', ['complete_company_info']),
    ).rejects.toBe(error);
    expect(transaction).toHaveBeenCalledTimes(1);
    expect(balance).toBe(0);
    expect(ledger).toEqual([]);
    expect(effects).not.toHaveBeenCalled();
  });
  it.each([
    {
      code: 'P2010',
      meta: { driverAdapterError: { cause: { originalCode: '40001' } } },
    },
    { code: 'P2034' },
    { code: 'P2010', meta: { code: '40001' } },
    { code: 'P2010', meta: { code: '40P01' } },
  ])('throws the original conflict after three attempts: %j', async (error) => {
    transaction
      .mockRejectedValueOnce(error)
      .mockRejectedValueOnce(error)
      .mockRejectedValueOnce(error);
    await expect(
      service.completeMissions('org', ['complete_company_info']),
    ).rejects.toBe(error);
    expect(transaction).toHaveBeenCalledTimes(3);
    expect(balance).toBe(0);
    expect(ledger).toEqual([]);
    expect(effects).not.toHaveBeenCalled();
  });
  it('does not regrant legacy claimed missions', async () => {
    missions[0].rewardClaimed = true;
    missions[0].isCompleted = true;
    await service.completeMissions('org', []);
    expect(grants).not.toHaveBeenCalled();
  });
  it('preserves the 175 mission reward amount', async () => {
    await service.completeMissions(
      'org',
      ONBOARDING_JOURNEY_MISSIONS.map((m) => m.id),
    );
    expect(balance).toBe(175);
  });
  it('pays +5 once per brand per answered card across retries and concurrent saves', async () => {
    const [first, concurrent] = await Promise.all([
      service.grantOnboardingAnswerCredits(
        'org',
        'brand-1',
        ['goals', 'audience', 'goals'],
        'user',
      ),
      service.grantOnboardingAnswerCredits('org', 'brand-1', ['goals']),
    ]);
    const retry = await service.grantOnboardingAnswerCredits('org', 'brand-1', [
      'goals',
      'audience',
    ]);
    const otherBrand = await service.grantOnboardingAnswerCredits(
      'org',
      'brand-2',
      ['goals'],
    );
    expect([...first, ...concurrent].sort()).toEqual(['audience', 'goals']);
    expect(retry).toEqual([]);
    expect(otherBrand).toEqual(['goals']);
    expect(balance).toBe(15);
    expect(ledger).toEqual([
      'onboarding:answer:brand-1:goals',
      'onboarding:answer:brand-1:audience',
      'onboarding:answer:brand-2:goals',
    ]);
    expect(grants).toHaveBeenCalledWith(
      expect.objectContaining({
        creditsToAdd: 5,
        source: 'onboarding-answer',
        options: expect.objectContaining({
          actorUserId: 'user',
          referenceId: 'brand-1',
          metadata: expect.objectContaining({ fieldId: 'audience' }),
        }),
      }),
      expect.anything(),
    );
  });
  it('never pays answer credits when credits are not metered', async () => {
    vi.mocked(deployment.usesMeteredCredits).mockReturnValue(false);
    expect(
      await service.grantOnboardingAnswerCredits('org', 'brand-1', ['goals']),
    ).toEqual([]);
    vi.mocked(deployment.usesMeteredCredits).mockReturnValue(true);
    vi.mocked(deployment.isSelfHostedDeployment).mockReturnValue(true);
    expect(
      await service.grantOnboardingAnswerCredits('org', 'brand-1', ['goals']),
    ).toEqual([]);
    expect(grants).not.toHaveBeenCalled();
    expect(transaction).not.toHaveBeenCalled();
  });
  it('persists self-hosted completion without calling the metered implementation', async () => {
    vi.mocked(deployment.isSelfHostedDeployment).mockReturnValue(true);
    vi.mocked(deployment.usesMeteredCredits).mockReturnValue(false);
    await service.completeMissions('org', ['complete_company_info']);
    expect(
      missions.find((m) => m.id === 'complete_company_info')?.isCompleted,
    ).toBe(true);
    expect(grants).not.toHaveBeenCalled();
  });
  describe('free-credit eligibility', () => {
    const evaluate = vi.fn();
    const guarded = new OnboardingCreditGrantsService(
      { runInTransaction: transaction } as unknown as TransactionUtil,
      {
        normalizeJourneyState:
          OrganizationSettingsService.prototype.normalizeJourneyState,
      } as OrganizationSettingsService,
      {
        addPromotionalCreditsInTransaction: grants,
        isNeverPaid,
        publishCreditAddition: effects,
      } as unknown as CreditsUtilsService,
      undefined,
      { evaluate } as unknown as SignupGrantEligibilityService,
    );

    describe('grantAgentSignupClaimBonus', () => {
      const withdrawal = {
        referenceId: 'cs_1',
        referenceType: WITHDRAWAL_REFERENCE_TYPE,
      };
      const claim = () =>
        guarded.grantAgentSignupClaimBonus('org', 'user', 'cs_1');

      beforeEach(() => {
        reversalMoves = [];
        evaluate.mockResolvedValue({
          cardKey: null,
          emailKey: 'mailbox-key',
          ipKey: null,
          isEligible: true,
        });
      });

      it('adds the bonus once per person', async () => {
        await expect(claim()).resolves.toBe(true);
        expect(balance).toBe(500);
        // Tied to its payment, so a refund of that payment finds it.
        expect(grants).toHaveBeenLastCalledWith(
          expect.objectContaining({
            options: expect.objectContaining({
              referenceId: 'cs_1',
              referenceType: CLAIM_BONUS_REFERENCE_TYPE,
            }),
          }),
          expect.anything(),
        );

        await claim();
        expect(balance).toBe(500);

        // Their next workspace gets nothing more.
        await expect(
          guarded.grantAgentSignupClaimBonus('second-org', 'user', 'cs_2'),
        ).resolves.toBe(false);
        expect(balance).toBe(500);
      });

      it('answers the same for a workspace that already has the bonus', async () => {
        historicalGift.mockResolvedValueOnce({ id: 'granted' });

        await expect(claim()).resolves.toBe(true);
        expect(balance).toBe(0);
      });

      it('gives nothing to a person who may not collect free credits', async () => {
        evaluate.mockResolvedValue({
          isEligible: false,
          reason: 'email-unverified',
        });

        await expect(claim()).resolves.toBe(false);
        expect(balance).toBe(0);
      });

      it('waits while the payment is taken back, and pays once it is returned', async () => {
        reversalMoves = [withdrawal];
        await expect(claim()).resolves.toBe(false);
        expect(balance).toBe(0);

        reversalMoves = [
          withdrawal,
          { referenceId: 'cs_1', referenceType: RETURN_REFERENCE_TYPE },
        ];
        await expect(claim()).resolves.toBe(true);
        expect(balance).toBe(500);
      });
    });

    describe('completeMissions', () => {
      it('pays no journey reward to an ineligible owner and pays it once they qualify', async () => {
        evaluate.mockResolvedValue({
          isEligible: false,
          reason: 'email-unverified',
        });

        await guarded.completeMissions(
          'org',
          ['complete_company_info'],
          'user',
        );

        expect(grants).not.toHaveBeenCalled();
        expect(balance).toBe(0);
        expect(evaluate).toHaveBeenCalledWith(expect.anything(), {
          source: 'onboarding-journey',
          userId: 'user',
        });
        const mission = missions.find((m) => m.id === 'complete_company_info');
        expect(mission?.isCompleted).toBe(true);
        expect(mission?.rewardClaimed).toBe(false);

        evaluate.mockResolvedValue({
          cardKey: null,
          emailKey: 'mailbox-key',
          ipKey: 'ip-key',
          isEligible: true,
        });
        await guarded.completeMissions('org', [], 'user');

        expect(balance).toBe(25);
        expect(
          missions.find((m) => m.id === 'complete_company_info')?.rewardClaimed,
        ).toBe(true);
      });

      it('judges the organization owner, not the member who completed the mission', async () => {
        evaluate.mockResolvedValue({
          cardKey: null,
          emailKey: null,
          ipKey: null,
          isEligible: true,
        });

        await guarded.completeMissions(
          'org',
          ['complete_company_info'],
          'member',
        );

        expect(evaluate).toHaveBeenCalledWith(expect.anything(), {
          source: 'onboarding-journey',
          userId: 'user',
        });
      });

      it('checks the first reward only and records the keys on it alone', async () => {
        evaluate.mockResolvedValue({
          cardKey: null,
          emailKey: 'mailbox-key',
          ipKey: 'ip-key',
          isEligible: true,
        });

        await guarded.completeMissions(
          'org',
          ['complete_company_info', 'publish_first_post'],
          'user',
        );
        await guarded.completeMissions('org', ['generate_first_image'], 'user');

        expect(evaluate).toHaveBeenCalledTimes(1);
        expect(grants).toHaveBeenCalledTimes(3);
        expect(grants.mock.calls[0]?.[0].options).toMatchObject({
          metadata: { emailKey: 'mailbox-key', ipKey: 'ip-key' },
        });
        for (const call of grants.mock.calls.slice(1)) {
          const { metadata } = call[0].options as {
            metadata?: Record<string, unknown>;
          };
          expect(metadata).not.toHaveProperty('emailKey');
          expect(metadata).not.toHaveProperty('ipKey');
        }
      });
    });
  });
});

describe('OnboardingCreditGrantsService paid trial', () => {
  const grants = vi.fn();
  const isNeverPaid = vi.fn<() => Promise<boolean>>();
  const transaction = vi.fn();
  const service = new OnboardingCreditGrantsService(
    { runInTransaction: transaction } as unknown as TransactionUtil,
    {} as OrganizationSettingsService,
    {
      addPromotionalCreditsInTransaction: grants,
      isNeverPaid,
      publishCreditAddition: vi.fn(),
    } as unknown as CreditsUtilsService,
  );

  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(deployment, 'isSelfHostedDeployment').mockReturnValue(false);
    vi.spyOn(deployment, 'usesMeteredCredits').mockReturnValue(true);
  });
  afterEach(() => vi.restoreAllMocks());

  it('pays no answer credits before the first payment', async () => {
    isNeverPaid.mockResolvedValue(true);

    await expect(
      service.grantOnboardingAnswerCredits('org', 'brand-1', ['goals']),
    ).resolves.toEqual([]);

    expect(grants).not.toHaveBeenCalled();
    expect(transaction).not.toHaveBeenCalled();
  });

  it('holds a completed mission reward until the organization has paid', async () => {
    isNeverPaid.mockResolvedValue(true);
    const state = OrganizationSettingsService.prototype.normalizeJourneyState();
    const update = vi.fn();
    transaction.mockImplementation(
      async (operation: (tx: PrismaTransactionClient) => Promise<unknown>) =>
        operation({
          organizationSetting: {
            findFirst: async () => ({
              id: 'settings',
              onboardingJourneyMissions: state,
            }),
            update,
          },
        } as unknown as PrismaTransactionClient),
    );
    const held = new OnboardingCreditGrantsService(
      { runInTransaction: transaction } as unknown as TransactionUtil,
      {
        normalizeJourneyState:
          OrganizationSettingsService.prototype.normalizeJourneyState,
      } as OrganizationSettingsService,
      {
        addPromotionalCreditsInTransaction: grants,
        isNeverPaid,
        publishCreditAddition: vi.fn(),
      } as unknown as CreditsUtilsService,
    );

    const result = await held.completeMissions('org', [
      'complete_company_info',
    ]);

    expect(grants).not.toHaveBeenCalled();
    const mission = result.find(
      (entry) => entry.id === 'complete_company_info',
    );
    expect(mission?.isCompleted).toBe(true);
    expect(mission?.rewardClaimed).toBe(false);
  });
});

describe('OnboardingCreditGrantsService aborted transactions', () => {
  it.each<{
    operation: string;
    run: (service: OnboardingCreditGrantsService) => Promise<unknown>;
  }>([
    {
      operation: 'onboarding.missions',
      run: (service) =>
        service.completeMissions('org', ['complete_company_info']),
    },
    {
      operation: 'onboarding.answers',
      run: (service) =>
        service.grantOnboardingAnswerCredits('org', 'brand-1', ['goals']),
    },
  ])(
    'reports an aborted $operation transaction by name',
    async ({ operation, run }) => {
      vi.spyOn(deployment, 'isSelfHostedDeployment').mockReturnValue(false);
      vi.spyOn(deployment, 'usesMeteredCredits').mockReturnValue(true);
      const failure = Object.assign(new Error('Foreign key failed'), {
        code: 'P2003',
      });
      const errors: string[] = [];
      const service = new OnboardingCreditGrantsService(
        new TransactionUtil(
          asPrismaService({ $transaction: () => Promise.reject(failure) }),
          createMockLogger({
            error: (message: string) => errors.push(message),
          }),
        ),
        {} as unknown as OrganizationSettingsService,
        { isNeverPaid: async () => false } as unknown as CreditsUtilsService,
      );

      await expect(run(service)).rejects.toBe(failure);

      expect(errors).toEqual([
        `Transaction aborted: ${operation} (foreign_key)`,
      ]);
    },
  );
});

describe('OnboardingCreditGrantsService.captureOnboardingCompletedBestEffort (genfeedai/genfeed.ai#4969)', () => {
  it('captures onboarding_completed through the injected funnel capture service', () => {
    const funnelCaptureService = {
      capture: vi.fn().mockResolvedValue(undefined),
    };
    const service = new OnboardingCreditGrantsService(
      {} as unknown as TransactionUtil,
      {} as unknown as OrganizationSettingsService,
      {} as unknown as CreditsUtilsService,
      funnelCaptureService as never,
    );

    service.captureOnboardingCompletedBestEffort('user-1');

    expect(funnelCaptureService.capture).toHaveBeenCalledTimes(1);
    expect(funnelCaptureService.capture).toHaveBeenCalledWith({
      distinctId: 'user-1',
      event: 'onboarding_completed',
    });
  });

  it('is a no-op when no funnel capture service is configured', () => {
    const service = new OnboardingCreditGrantsService(
      {} as unknown as TransactionUtil,
      {} as unknown as OrganizationSettingsService,
      {} as unknown as CreditsUtilsService,
    );

    expect(() =>
      service.captureOnboardingCompletedBestEffort('user-1'),
    ).not.toThrow();
  });
});
