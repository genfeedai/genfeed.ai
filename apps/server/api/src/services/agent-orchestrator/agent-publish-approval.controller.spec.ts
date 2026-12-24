import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { AgentPublishApprovalController } from '@api/services/agent-orchestrator/agent-publish-approval.controller';
import type { AgentPublishApprovalService } from '@api/services/agent-orchestrator/tools/agent-publish-approval.service';
import { API_KEY_SCOPE_PRESETS } from '@genfeedai/contracts/constants';
import { ForbiddenException } from '@nestjs/common';

const apiKeyUser = (scopes: readonly string[]): User =>
  ({
    id: 'user-1',
    isApiKey: true,
    organizationId: 'org-1',
    scopes: [...scopes],
    userId: 'user-1',
  }) as User;

describe('AgentPublishApprovalController', () => {
  const publishApproval = { resolve: vi.fn() };
  const controller = new AgentPublishApprovalController(
    publishApproval as unknown as AgentPublishApprovalService,
  );
  const parameters = { workflowId: 'wf-1', enabled: true };

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('answers for the key organization', async () => {
    publishApproval.resolve.mockResolvedValueOnce({
      workflowFingerprint: 'graph-1',
    });

    await expect(
      controller.readPublishApproval(
        'set_workflow_schedule',
        { parameters },
        apiKeyUser(API_KEY_SCOPE_PRESETS.mcp),
      ),
    ).resolves.toEqual({
      requiresApproval: true,
      workflowFingerprint: 'graph-1',
    });
    expect(publishApproval.resolve).toHaveBeenCalledWith(
      'set_workflow_schedule',
      parameters,
      { organizationId: 'org-1' },
    );
  });

  it('refuses a key that may not call the tool', async () => {
    await expect(
      controller.readPublishApproval(
        'set_workflow_schedule',
        { parameters },
        apiKeyUser([]),
      ),
    ).rejects.toThrow(ForbiddenException);
  });

  it('asks for a run that publishes and not for one that does not', async () => {
    const run = (isPublishing: boolean) => ({
      run: {
        effect: isPublishing ? 'external' : 'internal',
        isDestructive: isPublishing,
        isOpenWorld: true,
        isPublishing,
      },
      workflowFingerprint: 'graph-1',
    });
    publishApproval.resolve
      .mockResolvedValueOnce(run(true))
      .mockResolvedValueOnce(run(false));
    const read = () =>
      controller.readPublishApproval(
        'execute_workflow',
        { parameters: { workflowId: 'wf-1' } },
        apiKeyUser(API_KEY_SCOPE_PRESETS.mcp),
      );

    await expect(read()).resolves.toEqual({
      isRunDestructive: true,
      isRunOpenWorld: true,
      requiresApproval: true,
      runEffect: 'external',
      workflowFingerprint: 'graph-1',
    });
    await expect(read()).resolves.toEqual({
      isRunDestructive: false,
      isRunOpenWorld: true,
      requiresApproval: false,
      runEffect: 'internal',
      workflowFingerprint: 'graph-1',
    });
  });

  it('refuses a tool that starts no publishing', async () => {
    await expect(
      controller.readPublishApproval(
        'create_post',
        {},
        apiKeyUser(API_KEY_SCOPE_PRESETS.mcp),
      ),
    ).rejects.toThrow('starts no publishing');
  });
});
