import { AgentMediaAssetGenerationService } from '@api/services/agent-orchestrator/tools/agent-media-asset-generation.service';
import type { ToolExecutionContext } from '@api/services/agent-orchestrator/tools/agent-tool-executor.service';
import { describe, expect, it } from 'vitest';

type ImageBodyBuilder = {
  buildImageGenerationBody(input: {
    ctx: ToolExecutionContext;
    params: Record<string, unknown>;
    prompt: string;
    references: string[];
  }): Record<string, unknown>;
};

function imageBody(params: Record<string, unknown>) {
  const service = new AgentMediaAssetGenerationService(
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
  );
  return (service as unknown as ImageBodyBuilder).buildImageGenerationBody({
    ctx: { organizationId: 'org', userId: 'user' } as ToolExecutionContext,
    params,
    prompt: 'a logo',
    references: [],
  });
}

describe('AgentMediaAssetGenerationService image body', () => {
  it('asks for a transparent background only when the caller did', () => {
    expect(imageBody({ transparentBackground: true })).toMatchObject({
      transparentBackground: true,
    });
    expect(imageBody({})).not.toHaveProperty('transparentBackground');
    expect(imageBody({ transparentBackground: false })).not.toHaveProperty(
      'transparentBackground',
    );
  });
});
