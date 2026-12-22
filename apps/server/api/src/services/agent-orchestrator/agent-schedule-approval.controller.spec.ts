import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { AgentScheduleApprovalController } from '@api/services/agent-orchestrator/agent-schedule-approval.controller';
import type { AgentScheduleApprovalService } from '@api/services/agent-orchestrator/tools/agent-schedule-approval.service';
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

describe('AgentScheduleApprovalController', () => {
  const scheduleApproval = { resolve: vi.fn() };
  const controller = new AgentScheduleApprovalController(
    scheduleApproval as unknown as AgentScheduleApprovalService,
  );
  const parameters = { workflowId: 'wf-1', enabled: true };

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('answers for the key organization', async () => {
    scheduleApproval.resolve.mockResolvedValueOnce({
      workflowFingerprint: 'graph-1',
    });

    await expect(
      controller.readScheduleApproval(
        'set_workflow_schedule',
        { parameters },
        apiKeyUser(API_KEY_SCOPE_PRESETS.mcp),
      ),
    ).resolves.toEqual({
      requiresApproval: true,
      workflowFingerprint: 'graph-1',
    });
    expect(scheduleApproval.resolve).toHaveBeenCalledWith(
      'set_workflow_schedule',
      parameters,
      { organizationId: 'org-1' },
    );
  });

  it('refuses a key that may not call the tool', async () => {
    await expect(
      controller.readScheduleApproval(
        'set_workflow_schedule',
        { parameters },
        apiKeyUser([]),
      ),
    ).rejects.toThrow(ForbiddenException);
  });

  it('refuses a tool that starts no schedule', async () => {
    await expect(
      controller.readScheduleApproval(
        'create_post',
        {},
        apiKeyUser(API_KEY_SCOPE_PRESETS.mcp),
      ),
    ).rejects.toThrow('starts no schedule');
  });
});
