import { ConnectedChannelWorkflowsListener } from '@api/collections/workflows/listeners/connected-channel-workflows.listener';
import { describe, expect, it } from 'vitest';

const event = {
  brandId: 'brand-1',
  credentialId: 'cred-1',
  organizationId: 'org-1',
  platform: 'instagram',
  userId: 'user-1',
};

/** Keeps what was installed and logged, so a test asserts the outcome. */
function build(options: { failAnalytics?: boolean } = {}) {
  const installed: string[] = [];
  const warnings: Array<{ context: Record<string, unknown>; message: string }> =
    [];
  const seeder = {
    ensureAnalyticsSyncWorkflows: async (userId: string, orgId: string) => {
      if (options.failAnalytics) throw new Error('db down');
      installed.push(`analytics-sync:${orgId}:${userId}`);
    },
    ensureContentLoopAutopilotWorkflows: async (
      userId: string,
      orgId: string,
    ) => {
      installed.push(`content-loop-autopilot:${orgId}:${userId}`);
    },
  };
  const logger = {
    warn: (message: string, context: Record<string, unknown>) => {
      warnings.push({ context, message });
    },
  };
  const listener = new ConnectedChannelWorkflowsListener(
    seeder as never,
    logger as never,
  );
  return { installed, listener, warnings };
}

describe('ConnectedChannelWorkflowsListener', () => {
  it('installs the analytics sync and the daily winner promotion for the organization', async () => {
    const { installed, listener, warnings } = build();

    await listener.handleCredentialConnected(event);

    expect(installed).toEqual([
      'analytics-sync:org-1:user-1',
      'content-loop-autopilot:org-1:user-1',
    ]);
    expect(warnings).toEqual([]);
  });

  it('never fails the connect when the install fails, and says so in the log', async () => {
    const { installed, listener, warnings } = build({ failAnalytics: true });

    await expect(listener.handleCredentialConnected(event)).resolves.toBe(
      undefined,
    );

    expect(installed).toEqual([]);
    expect(warnings).toEqual([
      {
        context: {
          credentialId: 'cred-1',
          error: 'db down',
          organizationId: 'org-1',
        },
        message: 'Could not install the loop for a connected channel',
      },
    ]);
  });
});
