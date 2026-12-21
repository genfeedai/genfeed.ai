import { getActionOriginContext } from '@api/action-origin/action-origin.context';
import { isYoutubeHiddenFrom } from '@api/action-origin/youtube-app-only.policy';
import { WorkflowWebhookService } from '@api/collections/workflows/services/workflow-webhook.service';
import { getOrganizationModuleExecutionContext } from '@api/common/organization-modules/organization-module-execution.context';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import {
  WorkflowExecutionTrigger,
  WorkflowWebhookAuthType,
} from '@genfeedai/contracts';
import { HttpException } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';

describe('WorkflowWebhookService', () => {
  const prisma = {
    $executeRaw: vi.fn(),
    $queryRaw: vi.fn(),
    workflow: {
      findFirst: vi.fn(),
      update: vi.fn(),
    },
  };
  const configService = {
    apiUrl: 'https://api.test.genfeed.ai',
  };
  const workflowsService = {
    findOne: vi.fn(),
  };
  const workflowExecutorService = {
    executeManualWorkflow: vi.fn(),
  };

  const moduleAccess = { assertAccess: vi.fn().mockResolvedValue(undefined) };
  let service: WorkflowWebhookService;

  beforeEach(() => {
    vi.clearAllMocks();
    moduleAccess.assertAccess.mockResolvedValue(undefined);
    service = new WorkflowWebhookService(
      prisma as never,
      configService as never,
      workflowsService as never,
      moduleAccess as never,
      workflowExecutorService as never,
    );
  });

  describe('generateWebhook', () => {
    it('stores webhook credentials on the workflow config and returns the trigger URL', async () => {
      prisma.workflow.findFirst.mockResolvedValue({
        config: { existing: true },
        id: 'workflow-1',
        organizationId: 'org-1',
      });
      prisma.workflow.update.mockResolvedValue({});

      const result = await service.generateWebhook(
        'workflow-1',
        'org-1',
        WorkflowWebhookAuthType.SECRET,
      );

      expect(result.webhookId).toMatch(/^wh_/);
      expect(result.webhookSecret).toMatch(/^whsec_/);
      expect(result.authType).toBe('secret');
      expect(result.webhookUrl).toBe(
        `https://api.test.genfeed.ai/v1/webhooks/${result.webhookId}`,
      );
      expect(prisma.workflow.update).toHaveBeenCalledWith({
        data: {
          config: expect.objectContaining({
            existing: true,
            webhookAuthType: 'secret',
            webhookId: result.webhookId,
            webhookSecret: result.webhookSecret,
          }),
        },
        where: {
          id: 'workflow-1',
          isDeleted: false,
          organizationId: 'org-1',
        },
      });
    });

    it('generates a webhook id and secret with at least 128/256 bits of CSPRNG entropy (base64url)', async () => {
      // Regression coverage for #5248: `wh_${Date.now()...}_${Math.random()...}`
      // and a `Math.random()`-driven secret are both predictable and, for
      // `authType: 'none'` webhooks, the id is the only credential.
      prisma.workflow.findFirst.mockResolvedValue({
        config: {},
        id: 'workflow-1',
        organizationId: 'org-1',
      });
      prisma.workflow.update.mockResolvedValue({});

      const result = await service.generateWebhook(
        'workflow-1',
        'org-1',
        WorkflowWebhookAuthType.SECRET,
      );

      // base64url of 16 bytes (128 bits) is 22 chars, no padding/+/ or /.
      expect(result.webhookId).toMatch(/^wh_[A-Za-z0-9_-]{22}$/);
      // base64url of 32 bytes (256 bits) is 43 chars.
      expect(result.webhookSecret).toMatch(/^whsec_[A-Za-z0-9_-]{43}$/);
    });

    it('never repeats a webhook id or secret across calls', async () => {
      prisma.workflow.findFirst.mockResolvedValue({
        config: {},
        id: 'workflow-1',
        organizationId: 'org-1',
      });
      prisma.workflow.update.mockResolvedValue({});

      const results = await Promise.all(
        Array.from({ length: 20 }, () =>
          service.generateWebhook(
            'workflow-1',
            'org-1',
            WorkflowWebhookAuthType.SECRET,
          ),
        ),
      );

      expect(new Set(results.map((r) => r.webhookId)).size).toBe(20);
      expect(new Set(results.map((r) => r.webhookSecret)).size).toBe(20);
    });

    it('omits the secret when authType is none', async () => {
      prisma.workflow.findFirst.mockResolvedValue({
        config: {},
        id: 'workflow-1',
        organizationId: 'org-1',
      });
      prisma.workflow.update.mockResolvedValue({});

      const result = await service.generateWebhook(
        'workflow-1',
        'org-1',
        WorkflowWebhookAuthType.NONE,
      );

      expect(result.webhookSecret).toBeNull();
    });

    it('throws when the workflow does not exist', async () => {
      prisma.workflow.findFirst.mockResolvedValue(null);

      await expect(service.generateWebhook('missing', 'org-1')).rejects.toThrow(
        NotFoundException,
      );
    });
  });

  describe('deleteWebhook', () => {
    it('resets all webhook config fields', async () => {
      prisma.workflow.findFirst.mockResolvedValue({
        config: { webhookId: 'wh_1', webhookSecret: 'whsec_x' },
        id: 'workflow-1',
        organizationId: 'org-1',
      });
      prisma.workflow.update.mockResolvedValue({});

      await service.deleteWebhook('workflow-1', 'org-1');

      expect(prisma.workflow.update).toHaveBeenCalledWith({
        data: {
          config: expect.objectContaining({
            webhookAuthType: 'secret',
            webhookId: null,
            webhookLastTriggeredAt: null,
            webhookSecret: null,
            webhookTriggerCount: 0,
          }),
        },
        where: {
          id: 'workflow-1',
          isDeleted: false,
          organizationId: 'org-1',
        },
      });
    });
  });

  describe('findByWebhookId', () => {
    it('resolves the workflow through a database-side config filter', async () => {
      prisma.$queryRaw.mockResolvedValue([{ id: 'workflow-1' }]);
      workflowsService.findOne.mockResolvedValue({ id: 'workflow-1' });

      const result = await service.findByWebhookId('wh_1');

      expect(result).toEqual({ id: 'workflow-1' });
      expect(prisma.$queryRaw).toHaveBeenCalledTimes(1);
      expect(workflowsService.findOne).toHaveBeenCalledWith({
        id: 'workflow-1',
      });
    });

    it('returns null when no workflow matches', async () => {
      prisma.$queryRaw.mockResolvedValue([]);

      const result = await service.findByWebhookId('wh_missing');

      expect(result).toBeNull();
      expect(workflowsService.findOne).not.toHaveBeenCalled();
    });
  });

  describe('triggerViaWebhook', () => {
    const nodeWorkflow = {
      id: 'workflow-1',
      config: { webhookId: 'wh_1' },
      nodes: [{ id: 'node-1' }],
      organizationId: 'org-1',
      userId: 'user-1',
      webhookTriggerCount: 2,
    };

    beforeEach(() => {
      prisma.$queryRaw.mockResolvedValue([{ id: 'workflow-1' }]);
      prisma.workflow.findFirst.mockResolvedValue({
        config: { webhookId: 'wh_1' },
        id: 'workflow-1',
        organizationId: 'org-1',
      });
      prisma.workflow.update.mockResolvedValue({});
      prisma.$executeRaw.mockResolvedValue(1);
    });

    it.each(['disabled', 'subscription-required'])(
      'rejects %s webhook work before counting or creating an execution',
      async (reason) => {
        workflowsService.findOne.mockResolvedValue(nodeWorkflow);
        moduleAccess.assertAccess.mockRejectedValueOnce(
          new HttpException({ reason }, 403),
        );
        await expect(
          service.triggerViaWebhook('wh_1', {
            moduleId: 'playground',
            organizationId: 'other-org',
          }),
        ).rejects.toMatchObject({ status: 403 });
        expect(moduleAccess.assertAccess).toHaveBeenCalledWith(
          'org-1',
          'automation',
        );
        expect(prisma.$executeRaw).not.toHaveBeenCalled();
        expect(
          workflowExecutorService.executeManualWorkflow,
        ).not.toHaveBeenCalled();
      },
    );

    it('rejects unavailable policy before any trigger bookkeeping write', async () => {
      workflowsService.findOne.mockResolvedValue(nodeWorkflow);
      moduleAccess.assertAccess.mockRejectedValueOnce(
        new HttpException('Module access unavailable', 503),
      );
      await expect(service.triggerViaWebhook('wh_1', {})).rejects.toMatchObject(
        { status: 503 },
      );
      expect(prisma.$executeRaw).not.toHaveBeenCalled();
      expect(
        workflowExecutorService.executeManualWorkflow,
      ).not.toHaveBeenCalled();
    });

    it('runs as an outside caller for YouTube and keeps the origin other networks use', async () => {
      workflowsService.findOne.mockResolvedValue(nodeWorkflow);
      const originBefore = getActionOriginContext().origin;
      let observed: { isHidden: boolean; origin: string } | undefined;
      workflowExecutorService.executeManualWorkflow.mockImplementationOnce(
        async () => {
          observed = {
            isHidden: isYoutubeHiddenFrom(),
            origin: getActionOriginContext().origin,
          };
          return { executionId: 'run-1', status: 'started' };
        },
      );

      await service.triggerViaWebhook('wh_1', {});

      expect(observed).toEqual({ isHidden: true, origin: originBefore });
    });

    it('restores trusted Automation purpose across async execution and rechecks the next request', async () => {
      workflowsService.findOne.mockResolvedValue(nodeWorkflow);
      let observedScope: ReturnType<
        typeof getOrganizationModuleExecutionContext
      >;
      workflowExecutorService.executeManualWorkflow.mockImplementationOnce(
        async () => {
          await Promise.resolve();
          observedScope = getOrganizationModuleExecutionContext();
          return { executionId: 'run-1', status: 'started' };
        },
      );
      await service.triggerViaWebhook('wh_1', {
        moduleId: 'playground',
        organizationId: 'other-org',
      });
      expect(observedScope).toEqual({
        organizationId: 'org-1',
        moduleId: 'automation',
      });
      expect(getOrganizationModuleExecutionContext()).toBeUndefined();
      moduleAccess.assertAccess.mockRejectedValueOnce(
        new HttpException('Subscription expired', 403),
      );
      await expect(service.triggerViaWebhook('wh_1', {})).rejects.toMatchObject(
        { status: 403 },
      );
      expect(moduleAccess.assertAccess).toHaveBeenCalledTimes(2);
      expect(prisma.$executeRaw).toHaveBeenCalledTimes(1);
      expect(
        workflowExecutorService.executeManualWorkflow,
      ).toHaveBeenCalledTimes(1);
    });

    it('routes node workflows through the workflow executor and bumps trigger stats', async () => {
      workflowsService.findOne.mockResolvedValue(nodeWorkflow);
      workflowExecutorService.executeManualWorkflow.mockResolvedValue({
        executionId: 'run-1',
        status: 'started',
      });

      const result = await service.triggerViaWebhook('wh_1', { foo: 'bar' });

      expect(result).toEqual({ runId: 'run-1', status: 'started' });
      expect(
        workflowExecutorService.executeManualWorkflow,
      ).toHaveBeenCalledWith(
        'workflow-1',
        'user-1',
        'org-1',
        { foo: 'bar' },
        { triggerSource: 'webhook', webhookId: 'wh_1' },
        WorkflowExecutionTrigger.API,
        undefined,
        undefined,
      );
      expect(prisma.$executeRaw).toHaveBeenCalledTimes(1);
      expect(prisma.workflow.update).not.toHaveBeenCalled();
    });

    // Every webhook trigger runs the workflow executor. There is no
    // step-runner fallback for workflows that persist no builder nodes.
    it('executes node-less workflows through the workflow executor', async () => {
      workflowsService.findOne.mockResolvedValue({
        ...nodeWorkflow,
        nodes: [],
      });
      workflowExecutorService.executeManualWorkflow.mockResolvedValue({
        executionId: 'execution-1',
        status: 'RUNNING',
      });

      const result = await service.triggerViaWebhook('wh_1', {});

      expect(result).toEqual({ runId: 'execution-1', status: 'RUNNING' });
      expect(
        workflowExecutorService.executeManualWorkflow,
      ).toHaveBeenCalledWith(
        'workflow-1',
        'user-1',
        'org-1',
        {},
        { triggerSource: 'webhook', webhookId: 'wh_1' },
        WorkflowExecutionTrigger.API,
        undefined,
        undefined,
      );
    });

    it('rejects triggering workflows without an owner', async () => {
      workflowsService.findOne.mockResolvedValue({
        ...nodeWorkflow,
        organizationId: undefined,
        userId: undefined,
      });

      await expect(service.triggerViaWebhook('wh_1', {})).rejects.toThrow(
        'Systemic workflow templates cannot be executed directly',
      );
    });

    it('throws when the webhook does not resolve to a workflow', async () => {
      prisma.$queryRaw.mockResolvedValue([]);

      await expect(service.triggerViaWebhook('wh_missing', {})).rejects.toThrow(
        'Webhook not found or workflow deleted',
      );
    });
  });

  describe('trigger bookkeeping against the stored config', () => {
    interface StoredRow {
      config: Record<string, unknown>;
      id: string;
      organizationId: string;
    }

    let row: StoredRow;
    // Runs once, at the start of the next write: a change that lands after
    // the trigger read the workflow and before its write applies.
    let beforeNextWrite: (() => Promise<void>) | undefined;

    async function runBeforeNextWrite(): Promise<void> {
      const hook = beforeNextWrite;
      beforeNextWrite = undefined;
      await hook?.();
    }

    // Interprets the bookkeeping UPDATE the way Postgres does: only the two
    // bookkeeping keys change, the count is incremented from the stored value.
    async function applyBookkeepingUpdate(query: {
      values: unknown[];
    }): Promise<number> {
      await runBeforeNextWrite();
      const [triggeredAt, id, organizationId] = query.values;
      if (row.id !== id || row.organizationId !== organizationId) {
        return 0;
      }
      const stored = row.config.webhookTriggerCount;
      const current = typeof stored === 'number' ? stored : 0;
      row.config = {
        ...row.config,
        webhookLastTriggeredAt: triggeredAt,
        webhookTriggerCount: current + 1,
      };
      return 1;
    }

    beforeEach(() => {
      beforeNextWrite = undefined;
      row = {
        config: {
          webhookAuthType: 'secret',
          webhookId: 'wh_1',
          webhookSecret: 'whsec_old',
        },
        id: 'workflow-1',
        organizationId: 'org-1',
      };
      prisma.$queryRaw.mockResolvedValue([{ id: 'workflow-1' }]);
      prisma.$executeRaw.mockImplementation(applyBookkeepingUpdate);
      prisma.workflow.findFirst.mockImplementation(() =>
        Promise.resolve({ ...row, config: { ...row.config } }),
      );
      prisma.workflow.update.mockImplementation(
        async (args: { data: { config: Record<string, unknown> } }) => {
          await runBeforeNextWrite();
          row.config = { ...args.data.config };
          return {};
        },
      );
      workflowsService.findOne.mockImplementation(() =>
        Promise.resolve({
          id: 'workflow-1',
          organizationId: 'org-1',
          userId: 'user-1',
          webhookSecret: row.config.webhookSecret,
        }),
      );
      workflowExecutorService.executeManualWorkflow.mockResolvedValue({
        executionId: 'run-1',
        status: 'started',
      });
    });

    it('counts two deliveries and records the last trigger time', async () => {
      await service.triggerViaWebhook('wh_1', { n: 1 });
      await service.triggerViaWebhook('wh_1', { n: 2 });

      expect(row.config.webhookTriggerCount).toBe(2);
      expect(typeof row.config.webhookLastTriggeredAt).toBe('string');
    });

    it('keeps a secret rotated after the workflow was read', async () => {
      beforeNextWrite = async () => {
        await service.regenerateWebhookSecret('workflow-1', 'org-1');
      };
      const rotatedFrom = row.config.webhookSecret;

      await service.triggerViaWebhook('wh_1', {});

      expect(row.config.webhookSecret).toMatch(/^whsec_/);
      expect(row.config.webhookSecret).not.toBe(rotatedFrom);
      expect(row.config.webhookTriggerCount).toBe(1);
    });

    it('keeps a deleted webhook secret deleted', async () => {
      beforeNextWrite = async () => {
        await service.deleteWebhook('workflow-1', 'org-1');
      };

      await service.triggerViaWebhook('wh_1', {});

      expect(row.config.webhookSecret).toBeNull();
      expect(row.config.webhookId).toBeNull();
    });

    it('keeps an unrelated config key saved after the read', async () => {
      beforeNextWrite = () => {
        row.config = { ...row.config, concurrencyLimit: 4 };
        return Promise.resolve();
      };

      await service.triggerViaWebhook('wh_1', {});

      expect(row.config.concurrencyLimit).toBe(4);
      expect(row.config.webhookTriggerCount).toBe(1);
    });

    it('derives the run idempotency key from workflow id and delivery id', async () => {
      await service.triggerViaWebhook('wh_1', {}, 'delivery-1');
      await service.triggerViaWebhook('wh_1', {}, 'delivery-1');
      await service.triggerViaWebhook('wh_1', {}, 'delivery-2');
      await service.triggerViaWebhook('wh_1', {});

      const keys = workflowExecutorService.executeManualWorkflow.mock.calls.map(
        (call) => call[7],
      );
      expect(keys[0]).toMatch(/^webhook:workflow-1:[0-9a-f]{64}$/);
      expect(keys[1]).toBe(keys[0]);
      expect(keys[2]).not.toBe(keys[0]);
      expect(keys[3]).toBeUndefined();
    });
  });
});
