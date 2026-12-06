import { ConnectedChannelWorkflowsListener } from '@api/collections/workflows/listeners/connected-channel-workflows.listener';
import { describe, expect, it, vi } from 'vitest';

const event = {
  brandId: 'brand-1',
  credentialId: 'cred-1',
  organizationId: 'org-1',
  platform: 'instagram',
  userId: 'user-1',
};

function build() {
  const seeder = {
    ensureAnalyticsSyncWorkflows: vi.fn().mockResolvedValue(undefined),
    ensureContentLoopAutopilotWorkflows: vi.fn().mockResolvedValue(undefined),
  };
  const logger = { warn: vi.fn() };
  const listener = new ConnectedChannelWorkflowsListener(
    seeder as never,
    logger as never,
  );
  return { listener, logger, seeder };
}

describe('ConnectedChannelWorkflowsListener', () => {
  it('installs the analytics sync and the daily winner promotion for the organization', async () => {
    const { listener, seeder } = build();

    await listener.handleCredentialConnected(event);

    expect(seeder.ensureAnalyticsSyncWorkflows).toHaveBeenCalledWith(
      'user-1',
      'org-1',
    );
    expect(seeder.ensureContentLoopAutopilotWorkflows).toHaveBeenCalledWith(
      'user-1',
      'org-1',
    );
  });

  it('never fails the connect when the install fails, and says so in the log', async () => {
    const { listener, logger, seeder } = build();
    seeder.ensureAnalyticsSyncWorkflows.mockRejectedValue(new Error('db down'));

    await expect(listener.handleCredentialConnected(event)).resolves.toBe(
      undefined,
    );

    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringContaining('connected channel'),
      expect.objectContaining({ error: 'db down', organizationId: 'org-1' }),
    );
    expect(seeder.ensureContentLoopAutopilotWorkflows).not.toHaveBeenCalled();
  });
});
