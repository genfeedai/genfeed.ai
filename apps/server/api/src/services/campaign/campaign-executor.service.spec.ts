import { CampaignExecutorService } from '@api/services/campaign/campaign-executor.service';
import { CAMPAIGN_REPLY_ACTION_IDS } from '@api/services/campaign/campaign-reply-workflow-definition';
import {
  CampaignPlatform,
  CampaignStatus,
  CampaignType,
} from '@genfeedai/contracts';

describe('CampaignExecutorService workflow boundary', () => {
  const runner = {
    registerAction: vi.fn(),
    registerWorkflow: vi.fn(),
    runWorkflow: vi.fn(),
  };
  const service = new CampaignExecutorService(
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

    expect(runner.registerWorkflow).toHaveBeenCalledTimes(3);
    expect(
      runner.registerAction.mock.calls.map(([actionId]) => actionId).sort(),
    ).toEqual(Object.values(CAMPAIGN_REPLY_ACTION_IDS).sort());
  });

  it('durably dispatches pending targets through the batch workflow', async () => {
    runner.runWorkflow.mockResolvedValueOnce({
      result: { count: 3, results: [] },
    });

    const result = await service.processPendingTargets(
      {
        campaignType: CampaignType.MANUAL,
        id: 'campaign-1',
        organizationId: 'org-1',
        platform: CampaignPlatform.TWITTER,
        status: CampaignStatus.ACTIVE,
        userId: 'user-1',
      } as never,
      3,
    );

    expect(result).toEqual({
      failed: 0,
      processed: 3,
      skipped: 0,
      successful: 0,
    });
    expect(runner.runWorkflow).toHaveBeenCalledWith(
      expect.objectContaining({
        canonicalId: 'campaign.reply.process-pending-targets',
        inputValues: {
          request: {
            campaignId: 'campaign-1',
            limit: 3,
            organizationId: 'org-1',
          },
        },
      }),
    );
  });

  it('refuses to work for an organization other than the one of its run', async () => {
    service.onModuleInit();
    const discover = runner.registerAction.mock.calls.find(
      ([actionId]) => actionId === CAMPAIGN_REPLY_ACTION_IDS.DISCOVER_TARGETS,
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
    new CampaignExecutorService(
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
      { postReply: send } as never,
      runner as never,
    ).onModuleInit();
    const action = runner.registerAction.mock.calls.find(
      ([actionId]) => actionId === CAMPAIGN_REPLY_ACTION_IDS.SEND,
    )?.[1] as (request: unknown) => Promise<unknown>;

    await action({
      context: { organizationId: 'org-1' },
      input: {
        state: {
          campaignId: 'campaign-1',
          credentialId: 'credential-1',
          organizationId: 'org-1',
          targetId: 'target-1',
          replyText: 'Thanks!',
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
