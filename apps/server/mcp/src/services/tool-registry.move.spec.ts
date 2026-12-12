import type { LoggerService } from '@libs/logger/logger.service';
import type { ClientService } from '@mcp/services/client.service';
import { withMergedToolCalls } from '@mcp/services/tool-registry.endpoints.testing';
import { ToolRegistryService } from '@mcp/services/tool-registry.service';

/**
 * Moving Library assets to another brand, of this organization or another
 * one, is confirmed with the person in the conversation: the first call moves
 * nothing and never reaches the web approvals queue (#13016).
 */
const MOVE_RESULT = {
  moved: [
    {
      brandId: 'brand-b',
      droppedTagIds: ['tag-a'],
      folderId: null,
      id: 'asset-1',
      isCharacterCleared: true,
      organizationId: 'org-b',
    },
  ],
  refused: [{ id: 'asset-2', reason: 'used_by_post' }],
  targetBrandId: 'brand-b',
  targetOrganizationId: 'org-b',
};

const ORGANIZATIONS = [
  { id: 'org-a', isActive: true, label: 'Acme', slug: 'acme' },
  { id: 'org-b', isActive: false, label: 'Beta', slug: 'beta' },
];

function build(
  mode: 'standard' | 'claude' = 'standard',
  canSwitchOrganizations = false,
) {
  const client = {
    canSwitchOrganizations: vi.fn().mockResolvedValue(canSwitchOrganizations),
    createApproval: vi.fn(),
    executeAgentTool: vi.fn(),
    isApprovalRequired: vi.fn().mockResolvedValue(true),
    listBrands: vi.fn().mockResolvedValue([]),
    listOrganizations: vi.fn().mockResolvedValue(ORGANIZATIONS),
    content: { moveAssets: vi.fn().mockResolvedValue(MOVE_RESULT) },
    runConfirmed: vi.fn(async (work: () => Promise<unknown>) => work()),
    runInOrganization: vi.fn(
      async (_organizationId: string, work: () => Promise<unknown>) => work(),
    ),
    runYoutubeApproved: vi.fn(
      async (_approvalId: string, work: () => Promise<unknown>) => work(),
    ),
  };
  const logger = { debug: vi.fn(), error: vi.fn(), warn: vi.fn() };
  const registry = withMergedToolCalls(
    new ToolRegistryService(
      client as unknown as ClientService,
      logger as unknown as LoggerService,
      'user',
      undefined,
      mode,
      canSwitchOrganizations,
    ),
  );
  return { client, registry };
}

const MOVE = {
  arguments: { assetIds: ['asset-1', 'asset-2'], targetBrandId: 'brand-b' },
  name: 'move_library_assets',
};

describe('move_library_assets', () => {
  it('moves nothing on the first call and queues no approval', async () => {
    const { client, registry } = build();

    const result = await registry.handleToolCall(MOVE);

    expect(result).toMatchObject({
      isError: true,
      structuredContent: {
        code: 'confirmation_required',
        toolName: 'move_library_assets',
      },
    });
    expect(JSON.stringify(result)).toContain('Nothing was moved');
    expect(client.createApproval).not.toHaveBeenCalled();
    expect(client.content.moveAssets).not.toHaveBeenCalled();
  });

  it('moves the assets once the person has agreed, and reports every asset', async () => {
    const { client, registry } = build();

    const result = (await registry.handleToolCall({
      ...MOVE,
      arguments: { ...MOVE.arguments, confirmed: true },
    })) as {
      content: { text: string }[];
      structuredContent: { data: unknown };
    };

    expect(client.content.moveAssets).toHaveBeenCalledWith({
      assetIds: ['asset-1', 'asset-2'],
      targetBrandId: 'brand-b',
    });
    expect(client.createApproval).not.toHaveBeenCalled();
    const text = result.content[0].text;
    expect(text).toContain('Moved 1 of 2 assets to the target brand.');
    expect(text).toContain('1 lost tags the target brand cannot see.');
    expect(text).toContain('Not moved: 1 used by a post; detach it first.');
    // Ids stay in the structured result only.
    expect(text).not.toMatch(/asset-1|asset-2|brand-b|org-b/);
    expect(result.structuredContent.data).toEqual(MOVE_RESULT);
  });

  it('runs in the named organization and moves to a brand of another one', async () => {
    const { client, registry } = build('standard', true);

    const result = (await registry.handleToolCall({
      ...MOVE,
      arguments: { ...MOVE.arguments, confirmed: true, organization: 'acme' },
    })) as { isError?: boolean };

    expect(result.isError).toBeFalsy();
    expect(client.runInOrganization).toHaveBeenCalledWith(
      'org-a',
      expect.any(Function),
    );
    expect(client.content.moveAssets).toHaveBeenCalledWith({
      assetIds: ['asset-1', 'asset-2'],
      targetBrandId: 'brand-b',
    });
  });

  it.each([
    [{ assetIds: [], targetBrandId: 'brand-b' }, 'assetIds'],
    [
      {
        assetIds: Array.from({ length: 101 }, (_, index) => `asset-${index}`),
        targetBrandId: 'brand-b',
      },
      'assetIds',
    ],
    [{ assetIds: ['asset-1', ''], targetBrandId: 'brand-b' }, 'assetIds'],
    [{ assetIds: ['asset-1'] }, 'targetBrandId'],
  ])('refuses %j', async (args, field) => {
    const { client, registry } = build();

    const result = await registry.handleToolCall({
      arguments: { ...args, confirmed: true },
      name: 'move_library_assets',
    });

    expect(result).toMatchObject({ isError: true });
    expect(JSON.stringify(result)).toContain(field);
    expect(client.content.moveAssets).not.toHaveBeenCalled();
  });

  it('sends each asset id once', async () => {
    const { client, registry } = build();

    await registry.handleToolCall({
      arguments: {
        assetIds: ['asset-1', 'asset-1', 'asset-2'],
        confirmed: true,
        targetBrandId: 'brand-b',
      },
      name: 'move_library_assets',
    });

    expect(client.content.moveAssets).toHaveBeenCalledWith({
      assetIds: ['asset-1', 'asset-2'],
      targetBrandId: 'brand-b',
    });
  });

  it('is the move_assets action of control_release', async () => {
    const { client, registry } = build();

    const result = await registry.handleToolCall({
      arguments: { action: 'move_assets', input: MOVE.arguments },
      name: 'control_release',
    });

    expect(JSON.stringify(result)).toContain('Nothing was moved');
    expect(client.content.moveAssets).not.toHaveBeenCalled();
  });

  it('is not offered to the Claude connector', async () => {
    const { client, registry } = build('claude');

    const result = await registry.handleToolCall({
      ...MOVE,
      arguments: { ...MOVE.arguments, confirmed: true },
    });

    expect(result).toMatchObject({ isError: true });
    expect(client.content.moveAssets).not.toHaveBeenCalled();
  });
});
