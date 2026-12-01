import { AgentTransferExecutionListener } from '@api/collections/agent-transfers/listeners/agent-transfer-execution.listener';
import { describe, expect, it, vi } from 'vitest';

const event = {
  executionId: 'execution-1',
  organizationId: 'org-1',
  status: 'completed',
};

function makeListener(findFirst: ReturnType<typeof vi.fn>) {
  const logger = { error: vi.fn(), warn: vi.fn() };
  const prisma = {
    agentTransfer: { findFirst },
    workflowExecution: { findFirst: vi.fn() },
  };
  return {
    listener: new AgentTransferExecutionListener(
      prisma as never,
      logger as never,
    ),
    logger,
  };
}

describe('AgentTransferExecutionListener', () => {
  it('ignores an execution that has no transfer', async () => {
    const { listener, logger } = makeListener(vi.fn().mockResolvedValue(null));

    await listener.handleExecutionTerminal(event as never);

    expect(logger.error).not.toHaveBeenCalled();
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it('reports a transient database failure as a warning, because recovery replays it', async () => {
    const { listener, logger } = makeListener(
      vi
        .fn()
        .mockRejectedValue(
          new Error('timeout exceeded when trying to connect'),
        ),
    );

    await expect(
      listener.handleExecutionTerminal(event as never),
    ).resolves.toBeUndefined();

    expect(logger.error).not.toHaveBeenCalled();
    expect(logger.warn).toHaveBeenCalledOnce();
  });

  it('still reports any other failure as an error', async () => {
    const { listener, logger } = makeListener(
      vi.fn().mockRejectedValue(new Error('column does not exist')),
    );

    await listener.handleExecutionTerminal(event as never);

    expect(logger.error).toHaveBeenCalledOnce();
  });
});
