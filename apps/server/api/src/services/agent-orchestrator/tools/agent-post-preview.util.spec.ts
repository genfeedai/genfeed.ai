import {
  agentPostPreviewInclude,
  agentPostPreviewPopulate,
} from '@api/services/agent-orchestrator/tools/agent-post-preview.util';

describe('agent post preview reads', () => {
  it('keeps media deleted from the Library on the post, within the organization', () => {
    expect(agentPostPreviewInclude('org-1').ingredientLinks.where).toEqual({
      ingredient: { organizationId: 'org-1' },
    });
    expect(
      agentPostPreviewPopulate('org-1').find(
        ({ path }) => path === 'ingredients',
      )?.where,
    ).toEqual({ organizationId: 'org-1' });
  });
});
