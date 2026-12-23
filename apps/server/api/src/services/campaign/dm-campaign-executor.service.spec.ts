import { CAMPAIGN_DM_ACTION_IDS } from '@api/services/campaign/campaign-dm-workflow-definition';
import { DmCampaignExecutorService } from '@api/services/campaign/dm-campaign-executor.service';
import {
  CampaignPlatform,
  CampaignStatus,
  CampaignType,
} from '@genfeedai/contracts';

describe('DmCampaignExecutorService workflow boundary', () => {
  const runner = {
    registerAction: vi.fn(),
    registerWorkflow: vi.fn(),
    runWorkflow: vi.fn(),
  };
  const service = new DmCampaignExecutorService(
    { error: vi.fn(), log: vi.fn() } as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    runner as never,
  );

  beforeEach(() => vi.clearAllMocks());

  it('registers the target graph and every atomic action', () => {
    service.onModuleInit();

    expect(runner.registerWorkflow).toHaveBeenCalledTimes(2);
    expect(
      runner.registerAction.mock.calls.map(([actionId]) => actionId).sort(),
    ).toEqual(Object.values(CAMPAIGN_DM_ACTION_IDS).sort());
  });

  it('durably dispatches pending targets through the batch workflow', async () => {
    runner.runWorkflow.mockResolvedValueOnce({
      result: { count: 2, results: [] },
    });

    const result = await service.processPendingDmTargets(
      {
        campaignType: CampaignType.DM_OUTREACH,
        id: 'campaign-1',
        organizationId: 'org-1',
        platform: CampaignPlatform.TWITTER,
        status: CampaignStatus.ACTIVE,
        userId: 'user-1',
      } as never,
      2,
    );

    expect(result).toEqual({
      failed: 0,
      processed: 2,
      skipped: 0,
      successful: 0,
    });
    expect(runner.runWorkflow).toHaveBeenCalledWith(
      expect.objectContaining({
        canonicalId: 'campaign.dm.process-pending-targets',
        inputValues: {
          request: {
            campaignId: 'campaign-1',
            limit: 2,
            organizationId: 'org-1',
          },
        },
      }),
    );
  });

  it('refuses to work for an organization other than the one of its run', async () => {
    service.onModuleInit();
    const discover = runner.registerAction.mock.calls.find(
      ([actionId]) => actionId === CAMPAIGN_DM_ACTION_IDS.DISCOVER_TARGETS,
    )?.[1] as (action: unknown) => Promise<unknown>;

    await expect(
      discover({
        context: { organizationId: 'org-1' },
        input: {
          request: { campaignId: 'campaign-1', organizationId: 'org-2' },
        },
      }),
    ).rejects.toThrow('own organization');
  });

  it('sends for the person who owns the campaign', async () => {
    const send = vi.fn().mockResolvedValue({ success: true });
    new DmCampaignExecutorService(
      { error: vi.fn(), log: vi.fn() } as never,
      {
        findOneById: async () => ({
          id: 'campaign-1',
          organizationId: 'org-1',
          platform: CampaignPlatform.TWITTER,
          userId: 'user-1',
        }),
      } as never,
      { findOne: async () => ({ id: 'target-1' }) } as never,
      {
        findOne: async () => ({
          accessToken: 'token',
          brandId: 'brand-1',
          id: 'credential-1',
        }),
      } as never,
      {} as never,
      { sendDm: send } as never,
      runner as never,
    ).onModuleInit();
    const action = runner.registerAction.mock.calls.find(
      ([actionId]) => actionId === CAMPAIGN_DM_ACTION_IDS.SEND,
    )?.[1] as (request: unknown) => Promise<unknown>;

    await action({
      context: { organizationId: 'org-1' },
      input: {
        state: {
          campaignId: 'campaign-1',
          credentialId: 'credential-1',
          organizationId: 'org-1',
          targetId: 'target-1',
          dmText: 'hello',
          recipientUserId: 'recipient-1',
        },
      },
    });

    expect(send.mock.calls[0]?.[3]).toEqual({
      actorUserId: 'user-1',
      brandId: 'brand-1',
      organizationId: 'org-1',
    });
  });
});
