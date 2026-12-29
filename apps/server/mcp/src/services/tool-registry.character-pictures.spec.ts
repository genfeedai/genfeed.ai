import { createMockLogger } from '@libs/logger/logger.mock';
import type { ClientService } from '@mcp/services/client.service';
import { withMergedToolCalls } from '@mcp/services/tool-registry.endpoints.testing';
import { ToolRegistryService } from '@mcp/services/tool-registry.service';

/**
 * The picture actions of upload_media, against a stand-in for the API that
 * keeps the order of one character.
 */
function build(brands = [{ id: 'brand-1', label: 'Acme' }]) {
  let pictures = ['img-1', 'img-2'];
  const brandsUsed: (string | undefined)[] = [];
  const answer = (brandId: string | undefined, next: string[]) => {
    brandsUsed.push(brandId);
    pictures = next;
    return Promise.resolve({ characterId: 'c1', pictureAssetIds: next });
  };
  const client = {
    content: {
      addCharacterPictures: (p: { assetIds: string[]; brandId?: string }) =>
        answer(p.brandId, [...pictures, ...p.assetIds]),
      removeCharacterPicture: (p: { assetId: string; brandId?: string }) =>
        answer(
          p.brandId,
          pictures.filter((id) => id !== p.assetId),
        ),
      reorderCharacterPictures: (p: { assetIds: string[]; brandId?: string }) =>
        answer(p.brandId, p.assetIds),
    },
    executeAgentTool: vi
      .fn()
      .mockResolvedValue({ data: { brands }, success: true }),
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
  return { brandsUsed, pictures: () => pictures, run };
}

describe('character picture actions of upload_media', () => {
  it('adds pictures and returns the new order', async () => {
    const { brandsUsed, run } = build();

    await expect(
      run('add_pictures', { assetIds: ['img-3'] }),
    ).resolves.toMatchObject({
      structuredContent: {
        data: {
          characterId: 'c1',
          pictureAssetIds: ['img-1', 'img-2', 'img-3'],
        },
      },
    });
    expect(brandsUsed).toEqual(['brand-1']);
  });

  it('reorders at once, making the first picture the primary', async () => {
    const { pictures, run } = build();

    await run('order_pictures', { assetIds: ['img-2', 'img-1'] });

    expect(pictures()).toEqual(['img-2', 'img-1']);
  });

  it('removes a picture only after the person has agreed', async () => {
    const { pictures, run } = build();

    const first = await run('remove_picture', { assetId: 'img-1' });
    expect(first).toMatchObject({
      isError: true,
      structuredContent: { code: 'confirmation_required' },
    });
    expect(JSON.stringify(first)).toContain('stays in the Library');
    expect(pictures()).toEqual(['img-1', 'img-2']);

    await run('remove_picture', { assetId: 'img-1', confirmed: true });
    expect(pictures()).toEqual(['img-2']);
  });

  it('refuses more pictures than a character can hold', async () => {
    const { pictures, run } = build();

    const result = await run('add_pictures', {
      assetIds: Array.from({ length: 15 }, (_, index) => `new-${index}`),
    });

    expect(result).toMatchObject({ isError: true });
    expect(pictures()).toEqual(['img-1', 'img-2']);
  });

  it('asks a caller with several brands to name one', async () => {
    const { brandsUsed, run } = build([
      { id: 'brand-1', label: 'Acme' },
      { id: 'brand-2', label: 'Beta' },
    ]);

    const unnamed = await run('order_pictures', {
      assetIds: ['img-2', 'img-1'],
    });
    expect(JSON.stringify(unnamed)).toContain('Beta');
    expect(brandsUsed).toEqual([]);

    await run('order_pictures', {
      assetIds: ['img-2', 'img-1'],
      brandId: 'brand-2',
    });
    expect(brandsUsed).toEqual(['brand-2']);
  });
});
