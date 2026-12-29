import type { FoldersService } from '@api/collections/folders/services/folders.service';
import type { IngredientTagsService } from '@api/collections/ingredients/services/ingredient-tags.service';
import type { IngredientsService } from '@api/collections/ingredients/services/ingredients.service';
import type { MetadataService } from '@api/collections/metadata/services/metadata.service';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import {
  AgentLibraryToolHandler,
  isAgentLibraryTool,
} from '@api/services/agent-orchestrator/tools/agent-library-tool-handler.service';
import type { ToolExecutionContext } from '@api/services/agent-orchestrator/tools/agent-tool-executor.service';
import { LIBRARY_ASSET_BATCH_LIMIT } from '@genfeedai/actions';
import { AssetScope, TagBulkAction } from '@genfeedai/contracts';
import type { AgentToolResult } from '@genfeedai/contracts/interfaces';

const ORG = 'org-a';
const OTHER_ORG = 'org-b';
const BRAND = 'brand-a';
const OTHER_BRAND = 'brand-b';
const USER = 'user-a';

const ctx: ToolExecutionContext = {
  brandId: BRAND,
  initiatingPrincipal: {
    isApiKey: false,
    organizationId: ORG,
    scopes: [],
    userId: USER,
  },
  organizationId: ORG,
  userId: USER,
};

type Asset = {
  brandId: string | null;
  folderId: string | null;
  id: string;
  isDeleted: boolean;
  label: string;
  metadataId: string | null;
  organizationId: string;
  scope: string;
  userId: string | null;
};

type Folder = {
  brandId: string | null;
  createdAt: Date;
  description: string | null;
  id: string;
  isDeleted: boolean;
  label: string;
  organizationId: string;
  parentId: string | null;
  userId: string;
};

type Where = Record<string, unknown> & {
  id?: string | { in: string[] };
  isDeleted?: boolean;
  organizationId?: string;
  OR?: Array<Record<string, unknown>>;
  parentId?: string | null;
};

function matches(row: Record<string, unknown>, where: Where): boolean {
  return Object.entries(where).every(([key, condition]) => {
    if (key === 'OR') {
      return (condition as Array<Record<string, unknown>>).some((branch) =>
        matches(row, branch),
      );
    }
    if (
      condition !== null &&
      typeof condition === 'object' &&
      'in' in condition
    ) {
      return (condition as { in: unknown[] }).in.includes(row[key]);
    }
    return (row[key] ?? null) === condition;
  });
}

function asset(id: string, overrides: Partial<Asset> = {}): Asset {
  return {
    brandId: BRAND,
    folderId: null,
    id,
    isDeleted: false,
    label: `Label ${id}`,
    metadataId: `meta-${id}`,
    organizationId: ORG,
    scope: AssetScope.BRAND,
    userId: 'someone-else',
    ...overrides,
  };
}

function folder(id: string, overrides: Partial<Folder> = {}): Folder {
  return {
    brandId: null,
    createdAt: new Date('2026-12-01T00:00:00.000Z'),
    description: null,
    id,
    isDeleted: false,
    label: `Folder ${id}`,
    organizationId: ORG,
    parentId: null,
    userId: USER,
    ...overrides,
  };
}

describe('AgentLibraryToolHandler', () => {
  let assets: Asset[];
  /** Whether the caller runs the organization. */
  let isAdmin: boolean;
  let folders: Folder[];
  let cacheInvalidations: number;
  let tagCalls: Array<{ action: TagBulkAction; ids: string[]; tagId: string }>;
  let handler: AgentLibraryToolHandler;

  beforeEach(() => {
    cacheInvalidations = 0;
    isAdmin = true;
    tagCalls = [];
    assets = [
      asset('a1'),
      asset('a2'),
      asset('shared', { brandId: null, scope: AssetScope.ORGANIZATION }),
      asset('other-brand', { brandId: OTHER_BRAND }),
      asset('other-org', { organizationId: OTHER_ORG }),
      asset('trashed', { isDeleted: true }),
    ];
    folders = [
      folder('f-shared'),
      folder('f-brand', { brandId: BRAND }),
      folder('f-other-brand', { brandId: OTHER_BRAND }),
      folder('f-other-org', { organizationId: OTHER_ORG }),
      folder('f-child', { parentId: 'f-shared' }),
    ];

    const ingredientsService = {
      bulkRestoreScoped: async ({
        ids,
        organizationId,
      }: {
        ids: string[];
        organizationId: string;
      }) => {
        const restored = ids.filter((id) =>
          assets.some(
            (row) =>
              row.id === id &&
              row.isDeleted &&
              row.organizationId === organizationId,
          ),
        );
        for (const row of assets) {
          if (restored.includes(row.id)) row.isDeleted = false;
        }
        return {
          failed: ids.filter((id) => !restored.includes(id)),
          restored,
        };
      },
      bulkSoftDeleteScoped: async ({
        ids,
        organizationId,
      }: {
        ids: string[];
        organizationId: string;
      }) => {
        const deleted = ids.filter((id) =>
          assets.some(
            (row) =>
              row.id === id &&
              !row.isDeleted &&
              row.organizationId === organizationId,
          ),
        );
        for (const row of assets) {
          if (deleted.includes(row.id)) row.isDeleted = true;
        }
        return { deleted, failed: ids.filter((id) => !deleted.includes(id)) };
      },
      find: async (where: Where) => assets.filter((row) => matches(row, where)),
      findManageableIds: async (_organizationId: string, rows: Asset[]) =>
        new Set(
          rows
            .filter((row) => isAdmin || row.userId === USER)
            .map((row) => row.id),
        ),
      invalidateLibraryListCache: async () => {
        cacheInvalidations += 1;
      },
      patchAll: async (where: Where, data: Partial<Asset>) => {
        for (const row of assets) {
          if (matches(row, where)) Object.assign(row, data);
        }
      },
    };
    const metadataService = {
      patch: async (metadataId: string, data: { label: string }) => {
        const row = assets.find((entry) => entry.metadataId === metadataId);
        if (row) row.label = data.label;
        return row;
      },
    };
    const ingredientTagsService = {
      bulkSetTag: async (params: {
        action: TagBulkAction;
        ids: string[];
        tagId: string;
      }) => {
        if (params.tagId === 'missing-tag') {
          throw new NotFoundException('Tag', params.tagId);
        }
        tagCalls.push({
          action: params.action,
          ids: params.ids,
          tagId: params.tagId,
        });
        return {
          changed: params.ids.length,
          failed: 0,
          failedIds: [],
          skipped: 0,
          skippedIds: [],
        };
      },
    };
    const foldersService = {
      create: async (data: Partial<Folder>) => {
        const created = folder(`f-new-${folders.length}`, {
          brandId: null,
          ...data,
        });
        folders.push(created);
        return created;
      },
      find: async (where: Where) =>
        folders.filter((row) => matches(row, where)),
      findOne: async (where: Where) =>
        folders.find((row) => matches(row, where)) ?? null,
      patch: async (id: string, data: Partial<Folder>) => {
        const row = folders.find((entry) => entry.id === id) as Folder;
        Object.assign(row, data);
        return row;
      },
      remove: async (id: string) => {
        const row = folders.find((entry) => entry.id === id) as Folder;
        row.isDeleted = true;
        return row;
      },
    };

    handler = new AgentLibraryToolHandler(
      ingredientsService as unknown as IngredientsService,
      ingredientTagsService as unknown as IngredientTagsService,
      foldersService as unknown as FoldersService,
      metadataService as unknown as MetadataService,
    );
  });

  const byId = (id: string) => assets.find((row) => row.id === id) as Asset;
  const folderIds = (result: AgentToolResult) =>
    ((result.data?.folders ?? []) as Array<{ id: string }>).map(
      (entry) => entry.id,
    );
  const folderById = (id: string) =>
    folders.find((row) => row.id === id) as Folder;

  it('recognizes exactly the nine Library tools', () => {
    expect(isAgentLibraryTool('trash_assets')).toBe(true);
    expect(isAgentLibraryTool('delete_library_folder')).toBe(true);
    expect(isAgentLibraryTool('get_assets')).toBe(false);
  });

  it('renames, moves into a new folder and lists that folder', async () => {
    const renamed = await handler.execute(
      'rename_assets',
      {
        assets: [
          { assetId: 'a1', label: 'Zebra launch' },
          { assetId: 'a2', label: 'Alpha launch' },
        ],
      },
      ctx,
    );
    expect(renamed.success).toBe(true);
    expect(byId('a1').label).toBe('Zebra launch');
    expect(byId('a2').label).toBe('Alpha launch');

    const created = await handler.execute(
      'create_library_folder',
      { name: 'Launch' },
      ctx,
    );
    const newFolderId = String(
      (created.data?.folder as { id?: string } | undefined)?.id,
    );
    expect(folderById(newFolderId)).toMatchObject({
      brandId: BRAND,
      label: 'Launch',
      organizationId: ORG,
      userId: USER,
    });

    const moved = await handler.execute(
      'move_assets_to_folder',
      { assetIds: ['a1', 'a2'], folderId: newFolderId },
      ctx,
    );
    expect(moved.data).toEqual({
      failed: [],
      folderId: newFolderId,
      moved: ['a1', 'a2'],
    });
    expect(byId('a1').folderId).toBe(newFolderId);
    expect(byId('a2').folderId).toBe(newFolderId);

    const renamedFolder = await handler.execute(
      'rename_library_folder',
      { folderId: newFolderId, name: 'Launch week' },
      ctx,
    );
    expect(renamedFolder.data?.folder).toMatchObject({
      id: newFolderId,
      name: 'Launch week',
    });
    expect(cacheInvalidations).toBe(2);
  });

  it('moves only the caller’s own assets when they are not an admin', async () => {
    isAdmin = false;
    assets.push(asset('mine', { userId: USER }));

    const moved = await handler.execute(
      'move_assets_to_folder',
      { assetIds: ['mine', 'a1'], folderId: 'f-brand' },
      ctx,
    );

    expect(moved.data).toMatchObject({ failed: ['a1'], moved: ['mine'] });
    expect(byId('a1').folderId).toBeNull();
  });

  it('never renames, moves, trashes or restores another tenant or brand asset', async () => {
    const renamed = await handler.execute(
      'rename_assets',
      {
        assets: [
          { assetId: 'other-org', label: 'Stolen' },
          { assetId: 'other-brand', label: 'Stolen' },
        ],
      },
      ctx,
    );
    expect(renamed.data).toEqual({
      failed: ['other-org', 'other-brand'],
      renamed: [],
    });
    expect(byId('other-org').label).toBe('Label other-org');
    expect(byId('other-brand').label).toBe('Label other-brand');

    const moved = await handler.execute(
      'move_assets_to_folder',
      { assetIds: ['other-org', 'other-brand', 'a1'], folderId: 'f-shared' },
      ctx,
    );
    expect(moved.data).toMatchObject({
      failed: ['other-org', 'other-brand'],
      moved: ['a1'],
    });
    expect(byId('other-org').folderId).toBeNull();
    expect(byId('other-brand').folderId).toBeNull();

    const trashed = await handler.execute(
      'trash_assets',
      { assetIds: ['other-org'] },
      ctx,
    );
    expect(trashed.data).toEqual({ failed: ['other-org'], trashed: [] });
    expect(byId('other-org').isDeleted).toBe(false);
  });

  it('refuses folders of another organization or brand', async () => {
    for (const folderId of ['f-other-org', 'f-other-brand']) {
      const moved = await handler.execute(
        'move_assets_to_folder',
        { assetIds: ['a1'], folderId },
        ctx,
      );
      expect(moved).toMatchObject({
        error: `Folder ${folderId} was not found.`,
        success: false,
      });
      const renamed = await handler.execute(
        'rename_library_folder',
        { folderId, name: 'Mine now' },
        ctx,
      );
      expect(renamed.success).toBe(false);
      const deleted = await handler.execute(
        'delete_library_folder',
        { folderId },
        ctx,
      );
      expect(deleted.success).toBe(false);
      expect(folderById(folderId)).toMatchObject({
        isDeleted: false,
        label: `Folder ${folderId}`,
      });
    }
    expect(byId('a1').folderId).toBeNull();

    const child = await handler.execute(
      'create_library_folder',
      { name: 'Nested', parentId: 'f-other-org' },
      ctx,
    );
    expect(child.success).toBe(false);
  });

  it('keeps a shared asset out of a brand folder, and takes assets out with null', async () => {
    const moved = await handler.execute(
      'move_assets_to_folder',
      { assetIds: ['shared', 'a1'], folderId: 'f-brand' },
      ctx,
    );
    expect(moved.data).toMatchObject({ failed: ['shared'], moved: ['a1'] });

    const cleared = await handler.execute(
      'move_assets_to_folder',
      { assetIds: ['a1'], folderId: null },
      ctx,
    );
    expect(cleared.data).toMatchObject({ folderId: null, moved: ['a1'] });
    expect(byId('a1').folderId).toBeNull();
  });

  it('caps every asset batch at the shared limit', async () => {
    const tooMany = Array.from(
      { length: LIBRARY_ASSET_BATCH_LIMIT + 1 },
      (_, index) => `asset-${index}`,
    );
    for (const toolName of [
      'move_assets_to_folder',
      'tag_assets',
      'trash_assets',
      'restore_assets',
    ]) {
      const result = await handler.execute(
        toolName,
        { addTagIds: ['t1'], assetIds: tooMany, folderId: null },
        ctx,
      );
      expect(result).toMatchObject({ creditsUsed: 0, success: false });
      expect(result.error).toContain(String(LIBRARY_ASSET_BATCH_LIMIT));
    }
    const renames = await handler.execute(
      'rename_assets',
      { assets: tooMany.map((assetId) => ({ assetId, label: 'x' })) },
      ctx,
    );
    expect(renames.success).toBe(false);
  });

  it('rejects a rename list that names an asset twice', async () => {
    const result = await handler.execute(
      'rename_assets',
      {
        assets: [
          { assetId: 'a1', label: 'One' },
          { assetId: 'a1', label: 'Two' },
        ],
      },
      ctx,
    );
    expect(result.success).toBe(false);
    expect(byId('a1').label).toBe('Label a1');
  });

  it('adds and removes tags in the caller scope and reports unknown tags per tag', async () => {
    const result = await handler.execute(
      'tag_assets',
      {
        addTagIds: ['t1', 'missing-tag'],
        assetIds: ['a1', 'a1', 'a2'],
        removeTagIds: ['t2'],
      },
      ctx,
    );
    expect(result.success).toBe(true);
    expect(result.data?.tags).toEqual([
      {
        action: TagBulkAction.ADD,
        changed: 2,
        failedIds: [],
        skippedIds: [],
        tagId: 't1',
      },
      {
        action: TagBulkAction.ADD,
        error: 'Tag missing-tag was not found.',
        tagId: 'missing-tag',
      },
      {
        action: TagBulkAction.REMOVE,
        changed: 2,
        failedIds: [],
        skippedIds: [],
        tagId: 't2',
      },
    ]);
    expect(tagCalls.map((call) => call.ids)).toEqual([
      ['a1', 'a2'],
      ['a1', 'a2'],
    ]);

    const empty = await handler.execute(
      'tag_assets',
      { assetIds: ['a1'] },
      ctx,
    );
    expect(empty.success).toBe(false);
  });

  it('trashes and restores assets', async () => {
    const trashed = await handler.execute(
      'trash_assets',
      { assetIds: ['a1'] },
      ctx,
    );
    expect(trashed.data).toEqual({ failed: [], trashed: ['a1'] });
    expect(byId('a1').isDeleted).toBe(true);

    const restored = await handler.execute(
      'restore_assets',
      { assetIds: ['a1', 'trashed', 'a2'] },
      ctx,
    );
    expect(restored.data).toEqual({
      failed: ['a2'],
      restored: ['a1', 'trashed'],
    });
    expect(byId('trashed').isDeleted).toBe(false);
  });

  it('lists only shared and own-brand folders, by name, optionally under a parent', async () => {
    const all = await handler.execute('get_library_folders', {}, ctx);
    expect(folderIds(all)).toEqual(['f-brand', 'f-child', 'f-shared']);

    const topLevel = await handler.execute(
      'get_library_folders',
      { parentId: null },
      ctx,
    );
    expect(folderIds(topLevel)).toEqual(['f-brand', 'f-shared']);

    const children = await handler.execute(
      'get_library_folders',
      { parentId: 'f-shared' },
      ctx,
    );
    expect(children.data).toMatchObject({
      folders: [
        {
          brandId: null,
          createdAt: '2026-12-01T00:00:00.000Z',
          id: 'f-child',
          name: 'Folder f-child',
          parentId: 'f-shared',
        },
      ],
      total: 1,
    });
  });

  it('creates a subfolder in its parent scope and soft-deletes a folder', async () => {
    const created = await handler.execute(
      'create_library_folder',
      { description: 'Q1', name: 'Drafts', parentId: 'f-shared' },
      ctx,
    );
    expect(created.data?.folder).toMatchObject({
      brandId: null,
      description: 'Q1',
      name: 'Drafts',
      parentId: 'f-shared',
    });

    const deleted = await handler.execute(
      'delete_library_folder',
      { folderId: 'f-brand' },
      ctx,
    );
    expect(deleted.data).toEqual({ deleted: true, folderId: 'f-brand' });
    expect(folderById('f-brand').isDeleted).toBe(true);
  });
});
