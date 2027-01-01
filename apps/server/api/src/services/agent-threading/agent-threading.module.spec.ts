import { AgentThreadingModule } from '@api/services/agent-threading/agent-threading.module';
import { AgentTurnReplyController } from '@api/services/agent-threading/controllers/agent-turn-reply.controller';
import { AgentTurnReplyService } from '@api/services/agent-threading/services/agent-turn-reply.service';

describe('AgentThreadingModule', () => {
  it('serves the route that reads a turn back', () => {
    expect(Reflect.getMetadata('controllers', AgentThreadingModule)).toContain(
      AgentTurnReplyController,
    );
    expect(Reflect.getMetadata('providers', AgentThreadingModule)).toContain(
      AgentTurnReplyService,
    );
  });
});
