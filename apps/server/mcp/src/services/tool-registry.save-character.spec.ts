import { createMockLogger } from '@libs/logger/logger.mock';
import type { ClientService } from '@mcp/services/client.service';
import { withMergedToolCalls } from '@mcp/services/tool-registry.endpoints.testing';
import { ToolRegistryService } from '@mcp/services/tool-registry.service';

/**
 * Saving a Library image as a character runs straight through MCP, in the
 * brand the caller names, so an agent can fill References without the web
 * app (#13017).
 */
function build() {
  const client = {
    content: { findSimilarCharacters: vi.fn().mockResolvedValue([]) },
    createApproval: vi.fn(),
    // The caller has one brand, so a call that names none acts in it.
    executeAgentTool: vi.fn().mockResolvedValue({
      data: { brands: [{ id: 'brand-1', label: 'Shipshitshow' }] },
      success: true,
    }),
    isApprovalRequired: vi.fn().mockResolvedValue(true),
    saveCharacter: vi.fn().mockResolvedValue({
      brandId: 'brand-2',
      handle: 'vincent',
      id: 'persona-1',
      label: 'Vincent',
      referenceIngredientIds: ['asset-1'],
      status: 'active',
    }),
  };
  const logger = createMockLogger();
  const registry = withMergedToolCalls(
    new ToolRegistryService(client as unknown as ClientService, logger, 'user'),
  );
  return { client, registry };
}

describe('save_character', () => {
  it('offers the similar character first and saves only somebody else', async () => {
    const { client, registry } = build();
    client.content.findSimilarCharacters.mockResolvedValue([
      {
        canAddPictures: true,
        handle: 'anna',
        id: 'persona-9',
        label: 'Anna',
        referenceIngredientIds: ['asset-7', 'asset-8'],
      },
    ]);
    const input = {
      assetId: 'asset-1',
      brandId: 'brand-2',
      handle: 'anna-2',
      label: 'Anna',
    };

    const offered = (await registry.handleToolCall({
      arguments: input,
      name: 'save_character',
    })) as { content: { text: string }[]; structuredContent: unknown };

    expect(client.saveCharacter).not.toHaveBeenCalled();
    expect(offered.content[0].text).toContain('persona-9');
    expect(offered.content[0].text).toContain('2 pictures');
    expect(offered.structuredContent).toMatchObject({
      data: { isSaved: false },
    });

    await registry.handleToolCall({
      arguments: { ...input, isDifferentPerson: true },
      name: 'save_character',
    });
    expect(client.saveCharacter).toHaveBeenCalledWith(input);
  });

  it('saves the image as a character of the named brand', async () => {
    const { client, registry } = build();

    const result = (await registry.handleToolCall({
      arguments: {
        assetId: 'asset-1',
        brandId: 'brand-2',
        handle: 'vincent',
        label: 'Vincent',
      },
      name: 'save_character',
    })) as { content: { text: string }[]; structuredContent: unknown };

    expect(client.saveCharacter).toHaveBeenCalledWith({
      assetId: 'asset-1',
      brandId: 'brand-2',
      handle: 'vincent',
      label: 'Vincent',
    });
    expect(result.content[0].text).toContain('@vincent');
    expect(result.structuredContent).toMatchObject({
      data: { id: 'persona-1' },
    });
  });

  it('runs as the make_character action of upload_media', async () => {
    const { client, registry } = build();

    const result = await registry.handleToolCall({
      arguments: {
        action: 'make_character',
        input: { assetId: 'asset-1', handle: 'mitchell', label: 'Mitchell' },
      },
      name: 'upload_media',
    });

    expect(client.saveCharacter).toHaveBeenCalledWith({
      assetId: 'asset-1',
      brandId: 'brand-1',
      handle: 'mitchell',
      label: 'Mitchell',
    });
    expect(result).toMatchObject({
      structuredContent: { data: { id: 'persona-1' } },
    });
  });

  it('refuses a handle that cannot be mentioned', async () => {
    const { client, registry } = build();

    const result = await registry.handleToolCall({
      arguments: { assetId: 'asset-1', handle: 'Vincent B', label: 'Vincent' },
      name: 'save_character',
    });

    expect(result).toMatchObject({ isError: true });
    expect(JSON.stringify(result)).toContain('handle');
    expect(client.saveCharacter).not.toHaveBeenCalled();
  });
});
