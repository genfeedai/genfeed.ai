import type { LoggerService } from '@libs/logger/logger.service';
import type { ClientService } from '@mcp/services/client.service';
import { withMergedToolCalls } from '@mcp/services/tool-registry.endpoints.testing';
import { ToolRegistryService } from '@mcp/services/tool-registry.service';

/**
 * The Library actions act in one brand. Without one, every brand asset failed
 * the move silently, so a caller with several brands names it, and a single
 * brand is filled in.
 */
function build(brands: { id: string; label: string }[]) {
  const client = {
    createApproval: vi.fn(),
    executeAgentTool: vi.fn((name: string, _args?: unknown) =>
      Promise.resolve(
        name === 'get_brands'
          ? { data: { brands }, success: true }
          : {
              creditsUsed: 0,
              data: { failed: [], moved: ['a1'] },
              success: true,
            },
      ),
    ),
    isApprovalRequired: vi.fn().mockResolvedValue(false),
  };
  const logger = { debug: vi.fn(), error: vi.fn(), warn: vi.fn() };
  const registry = withMergedToolCalls(
    new ToolRegistryService(
      client as unknown as ClientService,
      logger as unknown as LoggerService,
      'user',
    ),
  );
  return { client, registry };
}

const TWO_BRANDS = [
  { id: 'brand-1', label: 'Acme' },
  { id: 'brand-2', label: 'Beta' },
];

function moveCall(input: Record<string, unknown>) {
  return {
    arguments: { action: 'move', input },
    name: 'upload_media',
  };
}

/** The Library tool calls, as [tool, arguments], after the brand lookup. */
function libraryCalls(client: ReturnType<typeof build>['client']) {
  return client.executeAgentTool.mock.calls
    .filter(([name]) => name !== 'get_brands')
    .map(([name, args]) => [name, args]);
}

describe('Library actions brand', () => {
  it('tells callers to name the brand', () => {
    const { registry } = build(TWO_BRANDS);

    const uploadMedia = registry
      .getTools()
      .find((tool) => tool.name === 'upload_media');

    expect(uploadMedia?.description).toContain(
      'Library actions name the brand with input.brandId',
    );
  });

  it('asks a caller with several brands to name one', async () => {
    const { client, registry } = build(TWO_BRANDS);

    const result = await registry.handleToolCall(
      moveCall({ assetIds: ['a1'], folderId: 'f1' }),
    );

    expect(JSON.stringify(result)).toContain('Acme');
    expect(JSON.stringify(result)).toContain('brand-2');
    expect(libraryCalls(client)).toEqual([]);
  });

  it('moves in the brand the caller names', async () => {
    const { client, registry } = build(TWO_BRANDS);

    await registry.handleToolCall(
      moveCall({ assetIds: ['a1'], brandId: 'brand-2', folderId: 'f1' }),
    );

    expect(libraryCalls(client)).toEqual([
      [
        'move_assets_to_folder',
        { assetIds: ['a1'], brandId: 'brand-2', folderId: 'f1' },
      ],
    ]);
  });

  it('fills in the only brand', async () => {
    const { client, registry } = build([TWO_BRANDS[0]]);

    await registry.handleToolCall(
      moveCall({ assetIds: ['a1'], folderId: 'f1' }),
    );

    expect(libraryCalls(client)).toEqual([
      [
        'move_assets_to_folder',
        { assetIds: ['a1'], brandId: 'brand-1', folderId: 'f1' },
      ],
    ]);
  });
});
