import type { CharacterUsage } from '@genfeedai/contracts/interfaces';
import { createMockLogger } from '@libs/logger/logger.mock';
import type { ClientService } from '@mcp/services/client.service';
import { withMergedToolCalls } from '@mcp/services/tool-registry.endpoints.testing';
import { ToolRegistryService } from '@mcp/services/tool-registry.service';

const usage: CharacterUsage = {
  connectedAccountCount: 0,
  grantedOrganizationNames: [],
  hasVoice: false,
  isAutopilotEnabled: false,
  isUsedInOtherBrands: false,
  mediaCount: 4,
  pictureCount: 1,
  postCount: 3,
  scheduledPostCount: 2,
  trainingCount: 0,
};

/** The merge and delete actions of upload_media, against a stand-in API. */
function build() {
  const characters = new Set(['c1', 'c2']);
  const client = {
    content: {
      checkCharacter: ({ characterId }: { characterId: string }) =>
        Promise.resolve({
          characterId,
          merge: {
            addedBrandNames: ['Beta'],
            isAutopilotStopping: true,
            isVoiceMoving: false,
            leftOutIngredientIds: ['img-9'],
            organizationNamesGainingPictures: ['Partner'],
            referenceIngredientIds: ['img-1', 'img-2'],
            usage: { ...usage, isUsedInOtherBrands: true },
          },
          usage,
        }),
      deleteCharacter: ({ characterId }: { characterId: string }) => {
        characters.delete(characterId);
        return Promise.resolve({ characterId });
      },
      mergeCharacters: (p: { characterId: string; duplicateId: string }) => {
        characters.delete(p.duplicateId);
        return Promise.resolve({
          characterId: p.characterId,
          pictureAssetIds: ['img-1', 'img-2'],
        });
      },
    },
    executeAgentTool: vi.fn().mockResolvedValue({
      data: { brands: [{ id: 'brand-1', label: 'Acme' }] },
      success: true,
    }),
    isApprovalRequired: vi.fn().mockResolvedValue(true),
    runConfirmed: (work: () => Promise<unknown>) => work(),
  };
  const registry = withMergedToolCalls(
    new ToolRegistryService(
      client as unknown as ClientService,
      createMockLogger(),
      'user',
    ),
  );
  const run = (action: string, input: Record<string, unknown>) =>
    registry.handleToolCall({
      arguments: { action, input: { characterId: 'c1', ...input } },
      name: 'upload_media',
    });
  return { characters, run };
}

describe('merging and deleting characters through upload_media', () => {
  it.each([
    ['merge_duplicate', { duplicateId: 'c2' }, ['c1']],
    ['remove_character', {}, ['c2']],
  ])(
    'runs %s only after the person has agreed',
    async (action, input, left) => {
      const { characters, run } = build();

      const first = await run(action, input);
      expect(first).toMatchObject({
        isError: true,
        structuredContent: { code: 'confirmation_required' },
      });
      expect(JSON.stringify(first)).toContain('character_usage');
      expect([...characters]).toEqual(['c1', 'c2']);

      await run(action, { ...input, confirmed: true });
      expect([...characters]).toEqual(left);
    },
  );

  it('says what a merge changes before it is agreed', async () => {
    const { characters, run } = build();

    const text = JSON.stringify(
      await run('character_usage', { duplicateId: 'c2' }),
    );

    expect(text).toContain('3 posts (2 scheduled)');
    expect(text).toContain('1 picture of the duplicate will not fit');
    expect(text.match(/Also used in brands/g)).toHaveLength(1);
    expect(text).toContain('available to Beta too');
    expect(text).toContain('gains are shared with Partner too');
    expect(text).toContain('autopilot of the duplicate stops');
    expect([...characters]).toEqual(['c1', 'c2']);
  });
});
