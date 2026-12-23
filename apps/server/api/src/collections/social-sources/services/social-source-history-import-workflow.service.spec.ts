import type { SocialSourceHistoryImportService } from '@api/collections/social-sources/services/social-source-history-import.service';
import { SocialSourceHistoryImportWorkflowService } from '@api/collections/social-sources/services/social-source-history-import-workflow.service';
import type { SocialSourcesService } from '@api/collections/social-sources/services/social-sources.service';
import type { SystemWorkflowRunnerService } from '@api/collections/workflows/system-workflow-runner.service';
import {
  classifySourceCollectorFailure,
  SourceCollectionFailedException,
} from '@api/services/source-collector/source-collection-failed.exception';
import { getActionDefinition } from '@genfeedai/actions';
import {
  type ActionContractJsonSchema,
  compileActionContract,
} from '@genfeedai/workflows/engine';
import { createMockLogger } from '@libs/logger/logger.mock';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { describe, expect, it, vi } from 'vitest';

/** Checks a result the way the workflow engine does after the action runs. */
function validateRunOutput(result: unknown): void {
  const actionId = 'social-source.history-import.run';
  const action = getActionDefinition(actionId);
  if (!action) {
    throw new Error(`missing action: ${actionId}`);
  }
  compileActionContract(actionId, {
    inputSchema: action.inputSchema as ActionContractJsonSchema,
    outputSchema: action.outputSchema as ActionContractJsonSchema,
  }).validateOutput(result, {
    nodeId: 'run-history-import',
    runId: 'run-1',
    workflowId: 'history-import',
    workflowVersionId: 'v1',
  });
}

describe('SocialSourceHistoryImportWorkflowService', () => {
  function createHarness() {
    const source = {
      brandId: 'brand-1',
      handle: 'creator',
      id: 'source-1',
      organizationId: 'org-1',
      platform: 'twitter',
    };
    const warnings: unknown[][] = [];
    const historyImport = {
      markCompleted: vi.fn(),
      markFailed: vi.fn(),
      markRunning: vi.fn(),
    };
    const socialSourcesService = {
      importHistory: vi.fn(),
    };
    const prisma = {
      socialSource: {
        findFirst: vi.fn().mockResolvedValue(source),
      },
    };
    const service = new SocialSourceHistoryImportWorkflowService(
      asPrismaService(prisma),
      historyImport as unknown as SocialSourceHistoryImportService,
      socialSourcesService as unknown as SocialSourcesService,
      {} as unknown as SystemWorkflowRunnerService,
      createMockLogger({
        warn: (...args: unknown[]) => {
          warnings.push(args);
        },
      }),
    );
    return { historyImport, service, socialSourcesService, source, warnings };
  }

  const request = {
    brandId: 'brand-1',
    credentialId: 'cred-1',
    limit: 50,
    organizationId: 'org-1',
    sourceId: 'source-1',
    userId: 'user-1',
    windowDays: 30,
  };

  it('degrades gracefully when all collectors fail with X 403 spend-cap or forbidden errors', async () => {
    const { historyImport, service, socialSourcesService, warnings } =
      createHarness();
    const spendCapError = Object.assign(
      new Error(
        'Request failed with code 403 - Forbidden: Your monthly spend cap has been reached. (see https://api.x.com/2/problems/spend-cap-reached)',
      ),
      {
        code: 403,
        data: {
          detail: 'Your monthly spend cap has been reached.',
          status: 403,
          title: 'Forbidden',
          type: 'https://api.x.com/2/problems/spend-cap-reached',
        },
      },
    );
    const failures = [
      classifySourceCollectorFailure('brand-oauth', spendCapError),
      classifySourceCollectorFailure('app-bearer', spendCapError),
    ];
    expect(failures.map((f) => f.reason)).toEqual([
      'payment_required',
      'payment_required',
    ]);

    socialSourcesService.importHistory.mockRejectedValue(
      new SourceCollectionFailedException(
        'All source collectors failed for twitter/@creator',
        failures,
      ),
    );

    const result = await service.run(request);

    expect(historyImport.markFailed).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'source-1' }),
      expect.stringContaining(
        'All source collectors failed for twitter/@creator',
      ),
    );
    expect(result).toEqual({
      failure: expect.stringContaining(
        'All source collectors failed for twitter/@creator',
      ),
      importedCount: 0,
      provider: null,
      rejectedCount: 0,
      sourceId: 'source-1',
    });
    expect(warnings).toHaveLength(1);
    expect(() => validateRunOutput(result)).not.toThrow();
  });

  it('still rethrows unexpected internal errors after marking the import failed', async () => {
    const { historyImport, service, socialSourcesService } = createHarness();
    socialSourcesService.importHistory.mockRejectedValue(
      new Error('database connection lost'),
    );

    await expect(service.run(request)).rejects.toThrow(
      'database connection lost',
    );
    expect(historyImport.markFailed).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'source-1' }),
      'database connection lost',
    );
  });
});
