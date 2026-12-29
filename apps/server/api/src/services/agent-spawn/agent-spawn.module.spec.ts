import { AgentThreadsModule } from '@api/collections/agent-threads/agent-threads.module';
import { CreditsModule } from '@api/collections/credits/credits.module';
import { AgentSpawnModule } from '@api/services/agent-spawn/agent-spawn.module';
import { describe, expect, it } from 'vitest';

describe('AgentSpawnModule', () => {
  it('can read the threads a sub-agent is started from', () => {
    expect(Reflect.getMetadata('imports', AgentSpawnModule)).toContain(
      AgentThreadsModule,
    );
  });

  it('can read the balance before starting one', () => {
    expect(Reflect.getMetadata('imports', AgentSpawnModule)).toContain(
      CreditsModule,
    );
  });
});
