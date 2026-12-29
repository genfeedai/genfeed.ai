const runtime = vi.hoisted(() => ({ cloud: false }));
vi.mock('@genfeedai/config', async (original) => ({
  ...(await original<typeof import('@genfeedai/config')>()),
  isCloudDeployment: () => runtime.cloud,
}));
vi.mock('@libs/utils/encryption/encryption.util', () => ({
  EncryptionUtil: { decrypt: (value: string) => value },
}));

import { BrandAccessService } from '@api/authorization/brand-access/brand-access.service';
import type { CredentialsService } from '@api/collections/credentials/services/credentials.service';
import type { DistributionsService } from '@api/collections/distributions/services/distributions.service';
import type { WorkflowExecutionQueueService } from '@api/collections/workflows/services/workflow-execution-queue.service';
import type { RunSystemWorkflowInput } from '@api/collections/workflows/system-workflow-definition';
import type { SystemWorkflowRunnerService } from '@api/collections/workflows/system-workflow-runner.service';
import { TelegramDistributionService } from '@api/services/distribution/telegram/telegram-distribution.service';
import { TelegramBotApiService } from '@api/services/integrations/telegram/services/telegram-bot-api.service';
import { createSystemWorkflowRunnerMock } from '@api/shared/testing/system-workflow-runner-mock';
import { getActionDefinition } from '@genfeedai/actions';
import {
  DistributionContentType,
  MemberRole,
  PublishStatus,
} from '@genfeedai/contracts';
import { compileActionContract } from '@genfeedai/workflows/engine';
import { createMockLogger } from '@libs/logger/logger.mock';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import type { HttpService } from '@nestjs/axios';
import { of } from 'rxjs';

type Credential = {
  accessToken: string | null;
  brandId: string;
  externalId: string;
  id: string;
  isConnected: boolean;
  organizationId: string;
};
type Distribution = Record<string, unknown> & {
  id: string;
  status: string;
};

/**
 * Telegram credentials per brand, the distributions table, the workflow queue
 * and the Telegram Bot API, which records every request it receives.
 */
function buildService(credentials: Credential[]) {
  const distributions: Distribution[] = [];
  const queued: RunSystemWorkflowInput[] = [];
  const telegramRequests: { body: unknown; url: string }[] = [];
  /** The scheduler's live membership: `null` once they have left. */
  const scheduler: { member: { brands: string[]; role: MemberRole } | null } = {
    member: { brands: ['brand-1'], role: MemberRole.CREATOR },
  };
  const brandAccess = new BrandAccessService(
    asPrismaService({
      member: {
        findFirst: async () =>
          scheduler.member && {
            brands: scheduler.member.brands.map((id) => ({ id })),
            role: { key: scheduler.member.role },
          },
      },
    }),
  );
  const credentialsService = {
    findOne: async () => {
      throw new Error('organization-wide credential lookup must not run');
    },
    findOneSelect: async (where: {
      brandId?: { in: string[] };
      id?: string;
      organizationId: string;
    }) =>
      credentials.find(
        (row) =>
          row.organizationId === where.organizationId &&
          row.isConnected &&
          row.accessToken !== null &&
          (!where.id || row.id === where.id) &&
          (!where.brandId || where.brandId.in.includes(row.brandId)),
      ) ?? null,
    resolveBrandAccount: async (scope: {
      brandId: string;
      credentialId?: string;
      organizationId: string;
    }) =>
      credentials.find(
        (row) =>
          row.organizationId === scope.organizationId &&
          row.brandId === scope.brandId &&
          (!scope.credentialId || row.id === scope.credentialId),
      ) ?? null,
  };
  const byId = (id: string) => distributions.find((row) => row.id === id);
  const distributionsService = {
    createDistribution: async (
      organizationId: string,
      userId: string,
      dto: Record<string, unknown>,
      platform: string,
      status: string,
    ) => {
      const row = {
        ...dto,
        id: `distribution-${distributions.length + 1}`,
        organizationId,
        platform,
        status,
        userId,
      };
      distributions.push(row);
      return row;
    },
    findOne: async (where: {
      id: string;
      organizationId: string;
      status: string;
    }) => {
      const row = byId(where.id);
      return row?.organizationId === where.organizationId &&
        row.status === where.status
        ? row
        : null;
    },
    markAsFailed: async (id: string, error: string) => {
      Object.assign(byId(id) ?? {}, { error, status: PublishStatus.FAILED });
    },
    markAsPublished: async (id: string, messageId?: string) => {
      Object.assign(byId(id) ?? {}, {
        messageId,
        status: PublishStatus.PUBLISHED,
      });
    },
    patch: async (id: string, data: Record<string, unknown>) => {
      Object.assign(byId(id) ?? {}, data);
    },
  };
  const workflowQueue = {
    queueSystemWorkflow: async (input: RunSystemWorkflowInput) => {
      queued.push(input);
    },
  };
  const http = {
    post: (url: string, body: unknown) => {
      telegramRequests.push({ body, url });
      return of({ data: { ok: true, result: { message_id: 77 } } });
    },
  };
  const runner = createSystemWorkflowRunnerMock();
  const silent = () => undefined;
  const service = new TelegramDistributionService(
    credentialsService as unknown as CredentialsService,
    distributionsService as unknown as DistributionsService,
    workflowQueue as unknown as WorkflowExecutionQueueService,
    runner as unknown as SystemWorkflowRunnerService,
    new TelegramBotApiService(http as unknown as HttpService),
    createMockLogger({ error: silent, log: silent, warn: silent }),
    brandAccess,
  );
  service.onModuleInit();
  const runQueued = async () => {
    for (const input of queued.splice(0)) {
      await runner.runWorkflow(input);
    }
  };
  return {
    distributions,
    runner,
    runQueued,
    scheduler,
    service,
    telegramRequests,
  };
}

/** Holds every registered action's real output to its published contract. */
function enforceOutputContracts(
  runner: ReturnType<typeof createSystemWorkflowRunnerMock>,
) {
  const checked: string[] = [];
  for (const [actionId, execute] of runner.executors) {
    const action = getActionDefinition(actionId);
    if (!action) throw new Error(`Missing action ${actionId}`);
    const contract = compileActionContract(actionId, {
      inputSchema: action.inputSchema as Readonly<Record<string, unknown>>,
      outputSchema: action.outputSchema as Readonly<Record<string, unknown>>,
    });
    runner.executors.set(actionId, async (request) => {
      const output = await execute(request);
      contract.validateOutput(output, {
        nodeId: 'node',
        runId: 'run',
        workflowId: 'workflow',
        workflowVersionId: 'version',
      });
      checked.push(actionId);
      return output;
    });
  }
  return checked;
}

const brandBot: Credential = {
  accessToken: 'brand-1-token',
  brandId: 'brand-1',
  externalId: 'brand-1-chat',
  id: 'credential-brand-1',
  isConnected: true,
  organizationId: 'org-1',
};
const credentials: Credential[] = [
  brandBot,
  {
    accessToken: 'sibling-brand-token',
    brandId: 'brand-2',
    externalId: 'brand-2-chat',
    id: 'credential-from-another-brand',
    isConnected: true,
    organizationId: 'org-1',
  },
];
/** A linked group: a chat, but no bot of the organization's own. */
const linkedGroup: Credential = {
  ...brandBot,
  accessToken: null,
  id: 'credential-group',
};

const message = {
  brandId: 'brand-1',
  contentType: DistributionContentType.TEXT,
  organizationId: 'org-1',
  text: 'hello',
  userId: 'user-1',
};
/** A destination the caller names themselves. */
const forged = { ...message, chatId: 'someone-elses-chat' };
const tomorrow = () => new Date(Date.now() + 86_400_000);

const delivered = (token: string, chatId: string) => ({
  body: expect.objectContaining({ chat_id: chatId, text: 'hello' }),
  url: `https://api.telegram.org/bot${token}/sendMessage`,
});

describe('TelegramDistributionService', () => {
  beforeEach(() => {
    runtime.cloud = false;
  });

  it.each([
    ['lost the brand', { brands: ['brand-2'], role: MemberRole.CREATOR }],
    ['has no brand left', { brands: [], role: MemberRole.USER }],
    ['left the organization', null],
  ])(
    'does not send a scheduled message once its scheduler %s',
    async (_case, member) => {
      runtime.cloud = true;
      const harness = buildService(credentials);
      await harness.service.schedule({ ...message, scheduledAt: tomorrow() });
      harness.scheduler.member = member;

      await expect(harness.runQueued()).rejects.toThrow('Brand access denied');

      expect(harness.telegramRequests).toEqual([]);
    },
  );

  it.each([
    ['is still assigned the brand', true, ['brand-1'], MemberRole.CREATOR],
    ['is an admin without assignments', true, [], MemberRole.ADMIN],
    ['is self-hosted without assignments', false, [], MemberRole.CREATOR],
  ])(
    'sends a scheduled message when its scheduler %s',
    async (_case, cloud, brands, role) => {
      runtime.cloud = cloud;
      const harness = buildService(credentials);
      await harness.service.schedule({ ...message, scheduledAt: tomorrow() });
      harness.scheduler.member = { brands, role };

      await harness.runQueued();

      expect(harness.telegramRequests).toEqual([
        delivered('brand-1-token', 'brand-1-chat'),
      ]);
    },
  );

  it('sends with the brand credential and records the published message', async () => {
    const { distributions, service, telegramRequests } =
      buildService(credentials);

    await expect(
      service.sendImmediate({ ...message, credentialId: 'credential-brand-1' }),
    ).resolves.toEqual({
      distributionId: 'distribution-1',
      telegramMessageId: '77',
    });

    expect(telegramRequests).toEqual([
      delivered('brand-1-token', 'brand-1-chat'),
    ]);
    expect(distributions).toEqual([
      expect.objectContaining({
        chatId: 'brand-1-chat',
        messageId: '77',
        status: PublishStatus.PUBLISHED,
      }),
    ]);
  });

  it('sends to the connected chat, not to one the caller names', async () => {
    const { service, telegramRequests } = buildService(credentials);

    await service.sendImmediate(forged);

    expect(telegramRequests).toEqual([
      delivered('brand-1-token', 'brand-1-chat'),
    ]);
  });

  it("uses the organization's own bot and chat without a brand", async () => {
    const { distributions, service, telegramRequests } =
      buildService(credentials);

    await service.sendImmediate({ ...forged, brandId: undefined });

    expect(telegramRequests).toEqual([
      delivered('brand-1-token', 'brand-1-chat'),
    ]);
    expect(distributions).toEqual([
      expect.objectContaining({
        brandId: 'brand-1',
        credentialId: 'credential-brand-1',
      }),
    ]);
  });

  it('keeps a brand-limited caller without a brand on a bot of its brands', async () => {
    const { service, telegramRequests } = buildService(credentials);

    await service.sendImmediate({
      ...message,
      allowedBrandIds: ['brand-2'],
      brandId: undefined,
    });

    expect(telegramRequests).toEqual([
      delivered('sibling-brand-token', 'brand-2-chat'),
    ]);
  });

  it('sends nothing when a brand-limited caller has no bot on its brands', async () => {
    const { distributions, service, telegramRequests } =
      buildService(credentials);
    const limited = {
      ...message,
      allowedBrandIds: ['brand-3'],
      brandId: undefined,
    };

    await expect(service.sendImmediate(limited)).rejects.toThrow('Telegram');
    await expect(
      service.schedule({ ...limited, scheduledAt: tomorrow() }),
    ).rejects.toThrow('Telegram');

    expect(telegramRequests).toEqual([]);
    expect(distributions).toEqual([]);
  });

  it.each([
    ['no Telegram credential', [], undefined],
    ['only a linked group', [linkedGroup], undefined],
    ['only a linked group on the brand', [linkedGroup], 'brand-1'],
    [
      'only a disconnected bot on the brand',
      [{ ...brandBot, isConnected: false }],
      'brand-1',
    ],
  ])(
    'never sends for an organization with %s',
    async (_label, rows, brandId) => {
      const { distributions, service, telegramRequests } = buildService(rows);

      await expect(
        service.sendImmediate({ ...forged, brandId }),
      ).rejects.toThrow('Telegram');
      await expect(
        service.schedule({ ...forged, brandId, scheduledAt: tomorrow() }),
      ).rejects.toThrow('Telegram');

      expect(telegramRequests).toEqual([]);
      expect(distributions).toEqual([]);
    },
  );

  it.each([
    ['brand', { brandId: 'foreign-brand' }],
    ['credential', { credentialId: 'credential-foreign' }],
  ])(
    "refuses another organization's %s and stores nothing",
    async (_label, foreign) => {
      const { distributions, service, telegramRequests } = buildService([
        ...credentials,
        {
          ...brandBot,
          brandId: 'foreign-brand',
          id: 'credential-foreign',
          organizationId: 'org-2',
        },
      ]);

      await expect(
        service.sendImmediate({ ...message, ...foreign }),
      ).rejects.toThrow('Telegram');

      expect(telegramRequests).toEqual([]);
      expect(distributions).toEqual([]);
    },
  );

  it("rejects another brand's credential", async () => {
    const { service, telegramRequests } = buildService(credentials);

    await expect(
      service.sendImmediate({
        ...message,
        credentialId: 'credential-from-another-brand',
      }),
    ).rejects.toThrow('Telegram');

    expect(telegramRequests).toEqual([]);
  });

  it('delivers a scheduled message to the connected chat', async () => {
    const { runQueued, service, telegramRequests } = buildService(credentials);

    await service.schedule({ ...forged, scheduledAt: tomorrow() });
    await runQueued();

    expect(telegramRequests).toEqual([
      delivered('brand-1-token', 'brand-1-chat'),
    ]);
  });

  it('delivers a scheduled message through the action contracts', async () => {
    const { runner, runQueued, service, telegramRequests } =
      buildService(credentials);
    const checked = enforceOutputContracts(runner);

    await service.schedule({ ...message, scheduledAt: tomorrow() });
    await runQueued();

    expect(checked).toHaveLength(4);
    expect(telegramRequests).toEqual([
      delivered('brand-1-token', 'brand-1-chat'),
    ]);
  });

  it('does not deliver a scheduled message once its chat changed', async () => {
    const rows = [{ ...brandBot }];
    const { distributions, runQueued, service, telegramRequests } =
      buildService(rows);

    await service.schedule({ ...message, scheduledAt: tomorrow() });
    rows[0].externalId = 'another-chat';
    await expect(runQueued()).rejects.toThrow('no longer connected');

    expect(telegramRequests).toEqual([]);
    expect(distributions[0].status).not.toBe(PublishStatus.PUBLISHED);
  });
});
