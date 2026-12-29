import { AgentOrchestratorRecurringTaskService } from '@api/services/agent-orchestrator/agent-orchestrator-recurring-task.service';
import { AgentMessageRole } from '@genfeedai/contracts';

interface CreatedWorkflow {
  prompt?: unknown;
  schedule?: unknown;
  styleNotes?: unknown;
}

/** The real service over an in-memory runtime binding and conversation. */
function setup(history: { content: string; role: string }[] = []) {
  let binding: Record<string, unknown> | null = null;
  const created: CreatedWorkflow[] = [];
  const questions: string[] = [];
  const service: AgentOrchestratorRecurringTaskService = Reflect.construct(
    AgentOrchestratorRecurringTaskService,
    [
      {},
      {},
      { findOne: async () => null, updateThreadMetadata: async () => null },
      {
        addMessage: async () => undefined,
        getRecentMessages: async () => history,
      },
      { getOrganizationCreditsBalance: async () => 100 },
      {
        executeTool: async (_name: string, params: CreatedWorkflow) => {
          created.push(params);
          return { creditsUsed: 0, success: true };
        },
      },
      {
        buildAssistantUiActions: () => ({
          suggestedActions: [],
          uiActions: [],
        }),
      },
      {},
      { findOneSelect: async () => ({ timezone: 'UTC' }) },
      {},
      {
        publishStreamDoneOnly: async () => undefined,
        publishStreamInputRequest: async ({ title }: { title: string }) => {
          questions.push(title);
        },
      },
      {
        getBinding: async () => binding,
        upsertBinding: async (next: Record<string, unknown>) => {
          binding = next;
        },
      },
    ],
  );
  const say = (requestContent: string) =>
    service.tryHandleRecurringTaskDraftTurnStream({
      context: { organizationId: 'org-1', userId: 'user-1' },
      model: 'model-1',
      requestContent,
      seedTitle: 'seed',
      startedAt: '2026-12-20T00:00:00.000Z',
      threadId: 'thread-1',
    });
  return { created, questions, say };
}

describe('AgentOrchestratorRecurringTaskService', () => {
  it('takes the next message as the answer to the question it asked', async () => {
    const { created, questions, say } = setup();

    await say('Make a post every day at 5pm');
    expect(questions).toEqual(['Define the recurring brief']);

    await say('Our new running shoes for winter');
    expect(questions).toEqual([
      'Define the recurring brief',
      'Set the variation strategy',
    ]);

    await say('Keep the campaign consistent');
    expect(created).toEqual([
      expect.objectContaining({
        prompt: 'Our new running shoes for winter',
        styleNotes: 'Keep the campaign consistent',
      }),
    ]);
  });

  it('leaves later messages alone once the automation exists', async () => {
    const { created, say } = setup();
    await say('Make a post every day at 5pm');
    await say('Our new running shoes for winter');
    await say('Keep the campaign consistent');

    await expect(say('Thanks, what should I post today?')).resolves.toBe(false);
    expect(created).toHaveLength(1);
  });

  it.each([
    'Create a content agent for our brand that writes a daily post',
    'Hire an agent to make a post every day',
    'I want an X agent. 7 posts a week, no daily videos',
    'Use save_content_agent: one daily post on X',
  ])(
    'leaves a request for a content agent to the chat: %s',
    async (request) => {
      const { created, questions, say } = setup();

      await expect(say(request)).resolves.toBe(false);
      expect(questions).toEqual([]);
      expect(created).toEqual([]);
    },
  );

  it('leaves the cadence answer to the chat while an agent is set up', async () => {
    const { questions, say } = setup([
      {
        content:
          'Help me hire an agent to create recurring content for this brand. Then save it with save_content_agent.',
        role: AgentMessageRole.USER,
      },
      {
        content: 'What should it publish, where, and how often?',
        role: AgentMessageRole.ASSISTANT,
      },
    ]);

    await expect(say('A daily post on X')).resolves.toBe(false);
    expect(questions).toEqual([]);
  });

  it('still sets up an automation when only the assistant spoke of agents', async () => {
    const { questions, say } = setup([
      {
        content: 'You can also hire an agent for this.',
        role: AgentMessageRole.ASSISTANT,
      },
    ]);

    await expect(say('Make a post every day at 5pm')).resolves.toBe(true);
    expect(questions).toEqual(['Define the recurring brief']);
  });
});
