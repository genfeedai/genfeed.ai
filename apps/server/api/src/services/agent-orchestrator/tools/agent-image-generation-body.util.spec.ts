import { buildImageGenerationBody } from '@api/services/agent-orchestrator/tools/agent-image-generation-body.util';
import type { ToolExecutionContext } from '@api/services/agent-orchestrator/tools/agent-tool-executor.service';
import { describe, expect, it } from 'vitest';

function imageBody(params: Record<string, unknown>, model?: string) {
  return buildImageGenerationBody({
    ctx: { organizationId: 'org', userId: 'user' } as ToolExecutionContext,
    model,
    params,
    prompt: 'a logo',
    references: [],
  });
}

describe('buildImageGenerationBody', () => {
  it('asks for a transparent background only when the caller did', () => {
    expect(imageBody({ transparentBackground: true })).toMatchObject({
      transparentBackground: true,
    });
    expect(imageBody({})).not.toHaveProperty('transparentBackground');
    expect(imageBody({ transparentBackground: false })).not.toHaveProperty(
      'transparentBackground',
    );
  });

  it('hands the brand layer over as asked, for the request to validate', () => {
    const brandLayer = { headline: 'Open on Sunday', logo: true };
    expect(imageBody({ brandLayer })).toMatchObject({ brandLayer });
    expect(imageBody({})).not.toHaveProperty('brandLayer');
  });

  it('routes only when no model is chosen', () => {
    expect(imageBody({})).toMatchObject({ autoSelectModel: true });
    const named = imageBody({}, 'openai/gpt-image-2');
    expect(named).toMatchObject({ model: 'openai/gpt-image-2' });
    expect(named).not.toHaveProperty('autoSelectModel');
  });
});
