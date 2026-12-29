import type { CreateFolderDto } from '@api/collections/folders/dto/create-folder.dto';
import type { FolderDocument } from '@api/collections/folders/schemas/folder.schema';
import { FoldersService } from '@api/collections/folders/services/folders.service';
import {
  buildFolderScope,
  isFolderInScope,
} from '@api/collections/folders/utils/folder-scope.util';
import { IngredientTagsService } from '@api/collections/ingredients/services/ingredient-tags.service';
import { IngredientsService } from '@api/collections/ingredients/services/ingredients.service';
import type { AssetManager } from '@api/collections/ingredients/utils/ingredient-manage-access.util';
import { canEditAssetTags } from '@api/collections/ingredients/utils/ingredient-tag-edit-access.util';
import { MetadataService } from '@api/collections/metadata/services/metadata.service';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import type {
  AgentAssetRename,
  AgentAssetTagOutcome,
  AgentLibraryFolder,
} from '@api/services/agent-orchestrator/interfaces/agent-library-tools.interface';
import type { ToolExecutionContext } from '@api/services/agent-orchestrator/tools/agent-tool-executor.service';
import { scopedWhere } from '@api/tenancy/scoped-where';
import { LIBRARY_ASSET_BATCH_LIMIT } from '@genfeedai/actions';
import { TagBulkAction } from '@genfeedai/contracts';
import type { AgentToolResult } from '@genfeedai/contracts/interfaces';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

const MAX_TAGS_PER_CALL = 25;
const MAX_ASSET_LABEL_LENGTH = 200;
const MAX_ASSET_DESCRIPTION_LENGTH = 2000;
const MAX_FOLDER_NAME_LENGTH = 120;

export function isAgentLibraryTool(toolName: string): boolean {
  switch (toolName) {
    case 'rename_assets':
    case 'move_assets_to_folder':
    case 'tag_assets':
    case 'trash_assets':
    case 'restore_assets':
    case 'get_library_folders':
    case 'create_library_folder':
    case 'rename_library_folder':
    case 'delete_library_folder':
      return true;
    default:
      return false;
  }
}

function failure(error: string): AgentToolResult {
  return { creditsUsed: 0, error, success: false };
}

function done(data: Record<string, unknown>): AgentToolResult {
  return { creditsUsed: 0, data, success: true };
}

function readText(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

/** Unique, non-empty ids, or an error naming what is wrong with the list. */
function readIdList(
  value: unknown,
  field: string,
  { isRequired }: { isRequired: boolean },
): string[] | { error: string } {
  if (value === undefined && !isRequired) {
    return [];
  }
  if (!Array.isArray(value) || (isRequired && value.length === 0)) {
    return { error: `${field} must be a list of ids.` };
  }
  const ids = value.map(readText);
  if (ids.some((id) => !id)) {
    return { error: `${field} must hold ids only.` };
  }
  return [...new Set(ids)];
}

function readAssetIds(
  params: Record<string, unknown>,
): string[] | { error: string } {
  const ids = readIdList(params.assetIds, 'assetIds', { isRequired: true });
  if (!Array.isArray(ids)) {
    return ids;
  }
  if (ids.length > LIBRARY_ASSET_BATCH_LIMIT) {
    return {
      error: `assetIds takes at most ${LIBRARY_ASSET_BATCH_LIMIT} assets per call.`,
    };
  }
  return ids;
}

function readRenames(value: unknown): AgentAssetRename[] | { error: string } {
  if (!Array.isArray(value) || value.length === 0) {
    return { error: 'assets must list { assetId, label } pairs.' };
  }
  if (value.length > LIBRARY_ASSET_BATCH_LIMIT) {
    return {
      error: `assets takes at most ${LIBRARY_ASSET_BATCH_LIMIT} assets per call.`,
    };
  }

  const renames: AgentAssetRename[] = [];
  const seen = new Set<string>();
  for (const entry of value) {
    const item: Record<string, unknown> =
      entry && typeof entry === 'object'
        ? (entry as Record<string, unknown>)
        : {};
    const assetId = readText(item.assetId);
    const label = readText(item.label);
    if (!assetId || !label) {
      return { error: 'Every asset needs an assetId and a label.' };
    }
    if (label.length > MAX_ASSET_LABEL_LENGTH) {
      return {
        error: `A label is at most ${MAX_ASSET_LABEL_LENGTH} characters.`,
      };
    }
    if (
      item.description !== undefined &&
      typeof item.description !== 'string'
    ) {
      return { error: 'description must be text.' };
    }
    if (
      typeof item.description === 'string' &&
      item.description.length > MAX_ASSET_DESCRIPTION_LENGTH
    ) {
      return {
        error: `A description is at most ${MAX_ASSET_DESCRIPTION_LENGTH} characters.`,
      };
    }
    if (seen.has(assetId)) {
      return { error: `Asset ${assetId} is listed more than once.` };
    }
    seen.add(assetId);
    renames.push({
      assetId,
      ...(typeof item.description === 'string'
        ? { description: item.description }
        : {}),
      label,
    });
  }
  return renames;
}

function readFolderName(value: unknown): string | { error: string } {
  const name = readText(value);
  if (!name) {
    return { error: 'name is required.' };
  }
  if (name.length > MAX_FOLDER_NAME_LENGTH) {
    return {
      error: `A folder name is at most ${MAX_FOLDER_NAME_LENGTH} characters.`,
    };
  }
  return name;
}

function toAgentFolder(folder: FolderDocument): AgentLibraryFolder {
  return {
    brandId: folder.brandId ?? null,
    createdAt: new Date(folder.createdAt).toISOString(),
    description: folder.description ?? null,
    id: folder.id,
    name: folder.label,
    parentId: folder.parentId ?? null,
  };
}

/**
 * The Library organizing tools (#9606): rename, move, tag, trash and restore
 * assets, and list, create, rename and delete folders. Each one reads and
 * writes inside the caller's organization only and applies the REST rules:
 * an asset must be one the caller may edit (`canEditAssetTags`), and a folder
 * must be shared with the organization or belong to the caller's brand
 * (`isFolderInScope`). Ids that fail either rule are reported as failed or
 * "not found" and never changed.
 *
 * Trashing assets and deleting a folder are approval-required, so the
 * executor only reaches them once that exact call is approved.
 */
@Traced()
@Injectable()
export class AgentLibraryToolHandler {
  constructor(
    private readonly ingredientsService: IngredientsService,
    private readonly ingredientTagsService: IngredientTagsService,
    private readonly foldersService: FoldersService,
    private readonly metadataService: MetadataService,
  ) {}

  execute(
    toolName: string,
    params: Record<string, unknown>,
    ctx: ToolExecutionContext,
  ): Promise<AgentToolResult> {
    switch (toolName) {
      case 'rename_assets':
        return this.renameAssets(params, ctx);
      case 'move_assets_to_folder':
        return this.moveAssets(params, ctx);
      case 'tag_assets':
        return this.tagAssets(params, ctx);
      case 'trash_assets':
        return this.setAssetsTrashed(params, ctx, true);
      case 'restore_assets':
        return this.setAssetsTrashed(params, ctx, false);
      case 'get_library_folders':
        return this.listFolders(params, ctx);
      case 'create_library_folder':
        return this.createFolder(params, ctx);
      case 'rename_library_folder':
        return this.renameFolder(params, ctx);
      case 'delete_library_folder':
        return this.deleteFolder(params, ctx);
      default:
        return Promise.resolve(failure(`Unknown Library tool ${toolName}.`));
    }
  }

  private editor(ctx: ToolExecutionContext): AssetManager {
    return {
      brandId: ctx.brandId,
      isApiKey: ctx.apiKeyContext?.isApiKey,
      scopes: ctx.apiKeyContext?.scopes,
      userIds: [ctx.userId],
    };
  }

  /** The live assets of `ids` in the caller's organization that the caller may edit. */
  private async findEditableAssets(ids: string[], ctx: ToolExecutionContext) {
    const assets = await this.ingredientsService.find(
      scopedWhere(ctx.organizationId, { id: { in: ids } }),
    );
    const editor = this.editor(ctx);
    return new Map(
      assets
        .filter(
          (asset) =>
            asset.organizationId === ctx.organizationId &&
            canEditAssetTags(asset, editor),
        )
        .map((asset) => [asset.id, asset]),
    );
  }

  /** A live folder of the caller's organization that is shared or of the caller's brand. */
  private async findFolderInScope(
    folderId: string,
    ctx: ToolExecutionContext,
  ): Promise<FolderDocument | null> {
    const folder = await this.foldersService.findOne({
      id: folderId,
      isDeleted: false,
      organizationId: ctx.organizationId,
    });
    return folder && isFolderInScope(folder, ctx.organizationId, ctx.brandId)
      ? folder
      : null;
  }

  private async renameAssets(
    params: Record<string, unknown>,
    ctx: ToolExecutionContext,
  ): Promise<AgentToolResult> {
    const renames = readRenames(params.assets);
    if (!Array.isArray(renames)) {
      return failure(renames.error);
    }

    const editable = await this.findEditableAssets(
      renames.map((rename) => rename.assetId),
      ctx,
    );
    const renamed: AgentAssetRename[] = [];
    const failed: string[] = [];
    for (const rename of renames) {
      const metadataId = editable.get(rename.assetId)?.metadataId;
      if (!metadataId) {
        failed.push(rename.assetId);
        continue;
      }
      await this.metadataService.patch(metadataId, {
        ...(rename.description !== undefined
          ? { description: rename.description }
          : {}),
        label: rename.label,
      });
      renamed.push(rename);
    }

    if (renamed.length > 0) {
      await this.ingredientsService.invalidateLibraryListCache();
    }
    return done({ failed, renamed });
  }

  private async moveAssets(
    params: Record<string, unknown>,
    ctx: ToolExecutionContext,
  ): Promise<AgentToolResult> {
    const assetIds = readAssetIds(params);
    if (!Array.isArray(assetIds)) {
      return failure(assetIds.error);
    }
    if (params.folderId !== null && !readText(params.folderId)) {
      return failure(
        'folderId must be a folder id, or null to take the assets out of their folder.',
      );
    }

    const folderId =
      params.folderId === null ? null : readText(params.folderId);
    const folder = folderId
      ? await this.findFolderInScope(folderId, ctx)
      : null;
    if (folderId && !folder) {
      return failure(`Folder ${folderId} was not found.`);
    }

    const editable = await this.findEditableAssets(assetIds, ctx);
    const manageableIds = await this.ingredientsService.findManageableIds(
      ctx.organizationId,
      [...editable.values()],
      this.editor(ctx),
    );
    // Like the REST asset update: an asset of another brand stays put, and a
    // brand folder only takes that brand's assets.
    const moved = assetIds.filter((id) => {
      const asset = editable.get(id);
      if (!asset || !manageableIds.has(id)) {
        return false;
      }
      if (asset.brandId && asset.brandId !== ctx.brandId) {
        return false;
      }
      return !folder?.brandId || asset.brandId === folder.brandId;
    });
    const failed = assetIds.filter((id) => !moved.includes(id));

    if (moved.length > 0) {
      await this.ingredientsService.patchAll(
        scopedWhere(ctx.organizationId, { id: { in: moved } }),
        { folderId },
      );
      await this.ingredientsService.invalidateLibraryListCache();
    }
    return done({ failed, folderId, moved });
  }

  private async tagAssets(
    params: Record<string, unknown>,
    ctx: ToolExecutionContext,
  ): Promise<AgentToolResult> {
    const assetIds = readAssetIds(params);
    if (!Array.isArray(assetIds)) {
      return failure(assetIds.error);
    }
    const addTagIds = readIdList(params.addTagIds, 'addTagIds', {
      isRequired: false,
    });
    if (!Array.isArray(addTagIds)) {
      return failure(addTagIds.error);
    }
    const removeTagIds = readIdList(params.removeTagIds, 'removeTagIds', {
      isRequired: false,
    });
    if (!Array.isArray(removeTagIds)) {
      return failure(removeTagIds.error);
    }
    if (addTagIds.length + removeTagIds.length === 0) {
      return failure('tag_assets needs addTagIds or removeTagIds.');
    }
    if (
      addTagIds.length > MAX_TAGS_PER_CALL ||
      removeTagIds.length > MAX_TAGS_PER_CALL
    ) {
      return failure(
        `addTagIds and removeTagIds take at most ${MAX_TAGS_PER_CALL} tags each.`,
      );
    }

    const requests = [
      ...addTagIds.map((tagId) => ({ action: TagBulkAction.ADD, tagId })),
      ...removeTagIds.map((tagId) => ({ action: TagBulkAction.REMOVE, tagId })),
    ];
    const tags: AgentAssetTagOutcome[] = [];
    for (const { action, tagId } of requests) {
      try {
        const result = await this.ingredientTagsService.bulkSetTag({
          action,
          editor: this.editor(ctx),
          ids: assetIds,
          organizationId: ctx.organizationId,
          tagId,
        });
        tags.push({
          action,
          changed: result.changed,
          failedIds: result.failedIds,
          skippedIds: result.skippedIds,
          tagId,
        });
      } catch (error: unknown) {
        if (!(error instanceof NotFoundException)) {
          throw error;
        }
        tags.push({ action, error: `Tag ${tagId} was not found.`, tagId });
      }
    }

    if (tags.some((tag) => 'changed' in tag && tag.changed > 0)) {
      await this.ingredientsService.invalidateLibraryListCache();
    }
    return done({ assetIds, tags });
  }

  private async setAssetsTrashed(
    params: Record<string, unknown>,
    ctx: ToolExecutionContext,
    isTrashed: boolean,
  ): Promise<AgentToolResult> {
    const assetIds = readAssetIds(params);
    if (!Array.isArray(assetIds)) {
      return failure(assetIds.error);
    }

    const scope = {
      editor: this.editor(ctx),
      ids: assetIds,
      organizationId: ctx.organizationId,
    };
    const { changed, failed } = isTrashed
      ? await this.ingredientsService
          .bulkSoftDeleteScoped(scope)
          .then(({ deleted, failed }) => ({ changed: deleted, failed }))
      : await this.ingredientsService
          .bulkRestoreScoped(scope)
          .then(({ failed, restored }) => ({ changed: restored, failed }));

    if (changed.length > 0) {
      await this.ingredientsService.invalidateLibraryListCache();
    }
    return done(
      isTrashed ? { failed, trashed: changed } : { failed, restored: changed },
    );
  }

  private async listFolders(
    params: Record<string, unknown>,
    ctx: ToolExecutionContext,
  ): Promise<AgentToolResult> {
    if (
      params.parentId !== undefined &&
      params.parentId !== null &&
      !readText(params.parentId)
    ) {
      return failure(
        'parentId must be a folder id, or null for top-level folders.',
      );
    }
    const parentId =
      params.parentId === undefined || params.parentId === null
        ? params.parentId
        : readText(params.parentId);

    const folders = await this.foldersService.find({
      isDeleted: false,
      OR: buildFolderScope(ctx.organizationId, ctx.brandId),
      organizationId: ctx.organizationId,
      ...(parentId !== undefined ? { parentId } : {}),
    });
    const listed = folders
      .map(toAgentFolder)
      .sort((a, b) => a.name.localeCompare(b.name));
    return done({ folders: listed, total: listed.length });
  }

  private async createFolder(
    params: Record<string, unknown>,
    ctx: ToolExecutionContext,
  ): Promise<AgentToolResult> {
    const name = readFolderName(params.name);
    if (typeof name !== 'string') {
      return failure(name.error);
    }
    if (
      params.description !== undefined &&
      typeof params.description !== 'string'
    ) {
      return failure('description must be text.');
    }
    const parentId = readText(params.parentId);
    const parent = parentId
      ? await this.findFolderInScope(parentId, ctx)
      : null;
    if (parentId && !parent) {
      return failure(`Folder ${parentId} was not found.`);
    }

    // A subfolder takes its parent's scope; a top-level folder belongs to the
    // caller's brand, or to the whole organization when there is no brand.
    const brandId = parent ? (parent.brandId ?? undefined) : ctx.brandId;
    const createDto: CreateFolderDto & {
      organizationId: string;
      userId: string;
    } = {
      ...(brandId ? { brandId } : {}),
      ...(typeof params.description === 'string'
        ? { description: params.description }
        : {}),
      label: name,
      organizationId: ctx.organizationId,
      ...(parent ? { parentId: parent.id } : {}),
      userId: ctx.userId,
    };
    const folder = await this.foldersService.create(createDto);
    return done({ folder: toAgentFolder(folder) });
  }

  private async renameFolder(
    params: Record<string, unknown>,
    ctx: ToolExecutionContext,
  ): Promise<AgentToolResult> {
    const folderId = readText(params.folderId);
    if (!folderId) {
      return failure('folderId is required.');
    }
    const name = readFolderName(params.name);
    if (typeof name !== 'string') {
      return failure(name.error);
    }
    if (!(await this.findFolderInScope(folderId, ctx))) {
      return failure(`Folder ${folderId} was not found.`);
    }

    const folder = await this.foldersService.patch(folderId, { label: name });
    return done({ folder: toAgentFolder(folder) });
  }

  private async deleteFolder(
    params: Record<string, unknown>,
    ctx: ToolExecutionContext,
  ): Promise<AgentToolResult> {
    const folderId = readText(params.folderId);
    if (!folderId) {
      return failure('folderId is required.');
    }
    if (!(await this.findFolderInScope(folderId, ctx))) {
      return failure(`Folder ${folderId} was not found.`);
    }

    // Soft delete, like the REST route: the folder's assets and subfolders stay.
    await this.foldersService.remove(folderId);
    return done({ deleted: true, folderId });
  }
}
