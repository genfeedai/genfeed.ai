import type { AuthenticatedUser } from '@api/auth/interfaces/authenticated-user.interface';
import type { AgentMessagesService } from '@api/collections/agent-messages/services/agent-messages.service';
import { AgentThreadTurnsController } from '@api/collections/agent-threads/controllers/agent-thread-turns.controller';
import { AppendExternalAgentTurnDto } from '@api/collections/agent-threads/dto/append-external-agent-turn.dto';
import type { AgentLocalTurnCardsService } from '@api/collections/agent-threads/services/agent-local-turn-cards.service';
import type { AgentLocalTurnLiveService } from '@api/collections/agent-threads/services/agent-local-turn-live.service';
import type { AgentThreadsService } from '@api/collections/agent-threads/services/agent-threads.service';
import type { AgentTurnClaimsService } from '@api/collections/agent-threads/services/agent-turn-claims.service';
import type { UsersService } from '@api/collections/users/services/users.service';
import { RATE_LIMIT_KEY } from '@api/shared/decorators/rate-limit/rate-limit.decorator';
import { AGENT_EXTERNAL_RUNTIME_KEYS } from '@genfeedai/contracts/constants';
import { createMockLogger } from '@libs/logger/logger.mock';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';

vi.mock('@api/helpers/utils/error-response/error-response.util', () => ({
  ErrorResponse: {
    handle: vi.fn((error: unknown) => {
      throw error;
    }),
  },
}));

const user: AuthenticatedUser = {
  brandId: 'brand-1',
  id: 'user-1',
  organizationId: 'org-1',
  userId: 'user-1',
};

const validBody = {
  assistantMessage: 'Done.',
  runtimeKey: AGENT_EXTERNAL_RUNTIME_KEYS.CODEX_CLI,
  sessionId: '0199a213-81c0-7800-8aa1-bbab2a035a53',
  toolCalls: [{ name: 'get_brand_context', status: 'completed' }],
  userMessage: 'Plan my week',
};

async function validationErrors(body: object): Promise<string[]> {
  const errors = await validate(
    plainToInstance(AppendExternalAgentTurnDto, body),
    { whitelist: true },
  );
  return errors.map((error) => error.property);
}

describe('AgentThreadTurnsController external turns', () => {
  let appendExternalTurn: ReturnType<typeof vi.fn>;
  let keptCards: ReturnType<typeof vi.fn>;
  let finishLocal: ReturnType<typeof vi.fn>;
  let clearCards: ReturnType<typeof vi.fn>;
  let finishLive: ReturnType<typeof vi.fn>;
  let controller: AgentThreadTurnsController;

  beforeEach(() => {
    appendExternalTurn = vi.fn().mockResolvedValue({
      assistantMessage: {
        content: 'Done.',
        id: 'msg-2',
        metadata: { source: 'desktop-cli' },
      },
      thread: {
        config: {
          externalRuntime: {
            runtimeKey: AGENT_EXTERNAL_RUNTIME_KEYS.CODEX_CLI,
            sessionId: validBody.sessionId,
            updatedAt: '2026-09-25T10:00:00.000Z',
          },
        },
        id: 'thread-1',
        organizationId: 'org-1',
        runtimeKey: AGENT_EXTERNAL_RUNTIME_KEYS.CODEX_CLI,
      },
      userMessage: { id: 'msg-1' },
    });

    keptCards = vi.fn().mockResolvedValue([]);
    finishLive = vi.fn().mockResolvedValue(undefined);
    clearCards = vi.fn().mockResolvedValue(undefined);

    finishLocal = vi.fn().mockResolvedValue(true);
    controller = new AgentThreadTurnsController(
      { appendExternalTurn } as unknown as AgentThreadsService,
      {} as never,
      {} as never,
      {} as never,
      {} as AgentMessagesService,
      {} as UsersService,
      createMockLogger(),
      {
        clear: clearCards,
        list: keptCards,
      } as unknown as AgentLocalTurnCardsService,
      { finishLocal } as unknown as AgentTurnClaimsService,
      { finish: finishLive } as unknown as AgentLocalTurnLiveService,
    );
  });

  it('is user rate limited', () => {
    expect(
      Reflect.getMetadata(
        RATE_LIMIT_KEY,
        AgentThreadTurnsController.prototype.appendExternalTurn,
      ),
    ).toEqual({ limit: 30, scope: 'user', windowMs: 60_000 });
  });

  it('passes the authenticated organization and user to the service', async () => {
    await controller.appendExternalTurn(
      {} as never,
      'thread-1',
      validBody as AppendExternalAgentTurnDto,
      user,
    );

    expect(appendExternalTurn).toHaveBeenCalledWith(
      'thread-1',
      'org-1',
      'user-1',
      validBody,
      [],
    );
    expect(keptCards).not.toHaveBeenCalled();
  });

  it('saves the cards kept for the turn on the reply and then drops them', async () => {
    const card = { id: 'card-1', title: 'Image', type: 'ingredient_card' };
    keptCards.mockResolvedValue([card]);

    await controller.appendExternalTurn(
      {} as never,
      'thread-1',
      { ...validBody, turnId: 'turn-1' } as AppendExternalAgentTurnDto,
      user,
    );

    expect(keptCards).toHaveBeenCalledWith('thread-1', 'turn-1');
    expect(appendExternalTurn).toHaveBeenCalledWith(
      'thread-1',
      'org-1',
      'user-1',
      { ...validBody, turnId: 'turn-1' },
      [card],
    );
    expect(clearCards).toHaveBeenCalledWith('thread-1', 'turn-1');
  });

  it('writes the thread under the hold the turn was started with', async () => {
    await controller.appendExternalTurn(
      {} as never,
      'thread-1',
      {
        ...validBody,
        fence: 3,
        turnId: 'turn-1',
      } as AppendExternalAgentTurnDto,
      user,
    );
    const updateUnderHold = appendExternalTurn.mock.calls[0]?.[5];
    await updateUnderHold({ config: {}, runtimeKey: 'local/claude-cli' });

    expect(finishLocal).toHaveBeenCalledWith(
      {
        fence: 3,
        organizationId: 'org-1',
        threadId: 'thread-1',
        turnId: 'turn-1',
      },
      { config: {}, runtimeKey: 'local/claude-cli' },
    );
  });

  it('keeps the cards when the turn could not be saved', async () => {
    keptCards.mockResolvedValue([{ id: 'card-1' }]);
    appendExternalTurn.mockRejectedValue(new Error('thread archived'));

    await expect(
      controller.appendExternalTurn(
        {} as never,
        'thread-1',
        { ...validBody, turnId: 'turn-1' } as AppendExternalAgentTurnDto,
        user,
      ),
    ).rejects.toThrow('thread archived');
    expect(clearCards).not.toHaveBeenCalled();
  });

  it('rejects callers without an organization context', async () => {
    await expect(
      controller.appendExternalTurn(
        {} as never,
        'thread-1',
        validBody as AppendExternalAgentTurnDto,
        { id: 'user-1', userId: 'user-1' } as never,
      ),
    ).rejects.toThrow(/organization/i);
    expect(appendExternalTurn).not.toHaveBeenCalled();
  });

  it('serializes the thread with the resumable CLI session', async () => {
    const response = (await controller.appendExternalTurn(
      {} as never,
      'thread-1',
      validBody as AppendExternalAgentTurnDto,
      user,
    )) as { data: { attributes: Record<string, unknown> } };

    expect(response.data.attributes.externalRuntime).toEqual({
      runtimeKey: AGENT_EXTERNAL_RUNTIME_KEYS.CODEX_CLI,
      sessionId: validBody.sessionId,
      updatedAt: '2026-09-25T10:00:00.000Z',
    });
    expect(response.data.attributes).not.toHaveProperty('config');
  });

  describe('AppendExternalAgentTurnDto', () => {
    it('accepts a well-formed external turn', async () => {
      expect(await validationErrors(validBody)).toEqual([]);
    });

    it('rejects a turn id that is not a plain id', async () => {
      expect(await validationErrors({ ...validBody, turnId: 'a/b' })).toContain(
        'turnId',
      );
      expect(
        await validationErrors({ ...validBody, turnId: 'turn-1' }),
      ).toEqual([]);
    });

    it('rejects hosted or unknown runtime keys', async () => {
      expect(
        await validationErrors({ ...validBody, runtimeKey: 'hosted/genfeed' }),
      ).toContain('runtimeKey');
    });

    it('rejects session ids that could smuggle CLI arguments', async () => {
      expect(
        await validationErrors({ ...validBody, sessionId: '--resume evil' }),
      ).toContain('sessionId');
    });

    it('requires a user message', async () => {
      expect(
        await validationErrors({ ...validBody, userMessage: '' }),
      ).toContain('userMessage');
    });

    it('validates nested tool call status', async () => {
      expect(
        await validationErrors({
          ...validBody,
          toolCalls: [{ name: 'x', status: 'running' }],
        }),
      ).toContain('toolCalls');
    });
  });
});
