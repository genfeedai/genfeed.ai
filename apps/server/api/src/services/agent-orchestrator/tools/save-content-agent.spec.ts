import {
  buildContentAgentCreateInput,
  buildContentAgentUpdateInput,
  parseSaveContentAgentArgs,
  type SaveContentAgentRequest,
} from '@api/services/agent-orchestrator/tools/save-content-agent';

function parse(params: Record<string, unknown>): SaveContentAgentRequest {
  const request = parseSaveContentAgentArgs(params);
  if (typeof request === 'string') throw new Error(request);
  return request;
}

const plan = { dailyCreditBudget: 500, videoPreset: 'ugc', videosPerDay: 5 };

describe('save_content_agent daily video plan', () => {
  it('creates an agent with the budget, count and style the user asked for', () => {
    const request = parse({ ...plan, brandId: 'brand', label: 'Daily clips' });
    if (request.mode !== 'create') throw new Error('expected a create');
    expect(
      buildContentAgentCreateInput({
        organizationId: 'organization',
        request,
        userId: 'user',
      }),
    ).toMatchObject({ ...plan, publishPolicy: { autoPublishEnabled: false } });
  });

  it('turns the plan off without touching anything else', () => {
    const request = parse({ strategyId: 'agent', videosPerDay: 0 });
    if (request.mode !== 'update') throw new Error('expected an update');
    expect(buildContentAgentUpdateInput({ request })).toEqual({
      videosPerDay: 0,
    });
  });

  it.each([
    [{ videosPerDay: 6 }, 'videosPerDay'],
    [{ videosPerDay: 1.5 }, 'videosPerDay'],
    [{ dailyCreditBudget: 0 }, 'dailyCreditBudget'],
    [{ videoPreset: 'anime' }, 'videoPreset'],
    [{ startPaused: true }, 'startPaused'],
  ])('rejects %o', (params, field) => {
    expect(
      parseSaveContentAgentArgs({ ...params, strategyId: 'agent' }),
    ).toContain(field);
  });
});
