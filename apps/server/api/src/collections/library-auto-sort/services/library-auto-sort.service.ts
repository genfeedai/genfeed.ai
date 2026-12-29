import { buildFolderScope } from '@api/collections/folders/utils/folder-scope.util';
import {
  findManageableAssetIds,
  isOrganizationAssetAdmin,
} from '@api/collections/ingredients/utils/ingredient-manage-access.util';
import {
  buildLibraryAutoSortCacheKey,
  classifyLibraryAssetByRule,
  findLibraryAutoSortFolder,
  getLibraryAutoSortFolderLabel,
  isFiledLibraryAutoSortKind,
  LIBRARY_AUTO_SORT_CACHE_TTL_SECONDS,
  LIBRARY_AUTO_SORT_MAX_CAROUSEL_LINKS,
  LIBRARY_AUTO_SORT_MAX_FOLDERS,
  LIBRARY_AUTO_SORT_MAX_PERSONAS,
  LIBRARY_AUTO_SORT_MAX_TOKENS,
  LIBRARY_AUTO_SORT_SYSTEM_PROMPT,
  LIBRARY_AUTO_SORT_VISION_CONCURRENCY,
  type LibraryAutoSortActor,
  type LibraryAutoSortCandidate,
  type LibraryAutoSortClassified,
} from '@api/collections/library-auto-sort/utils/library-auto-sort.util';
import { calculateReportedTextCredits } from '@api/helpers/utils/text-pricing/text-pricing.util';
import { CacheService } from '@api/services/cache/cache.service';
import { LlmDispatcherService } from '@api/services/integrations/llm/llm-dispatcher.service';
import { MediaUrlService } from '@api/services/media-urls/media-url.service';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { createConcurrencyLimit } from '@api/shared/utils/create-concurrency-limit.util';
import { scopedWhere } from '@api/tenancy/scoped-where';
import { IngredientCategory, IngredientOrigin } from '@genfeedai/contracts';
import {
  type ILibraryAutoSortApplyGroup,
  type ILibraryAutoSortApplyResult,
  type ILibraryAutoSortGroup,
  type ILibraryAutoSortItem,
  type ILibraryAutoSortMove,
  type ILibraryAutoSortSuggestion,
  type ILibraryAutoSortUndoRequest,
  type ILibraryAutoSortUndoResult,
  LIBRARY_AUTO_SORT_CLASSIFICATION_SCHEMA_NAME,
  LIBRARY_AUTO_SORT_KINDS,
  LIBRARY_AUTO_SORT_MAX_CANDIDATES,
  LIBRARY_AUTO_SORT_MAX_VISION_CALLS,
  type LibraryAutoSortClassification,
  libraryAutoSortClassificationSchema,
} from '@genfeedai/contracts/api-types/contracts';
import { LLM_DEFAULTS } from '@genfeedai/contracts/constants';
import { ConfigService } from '@libs/config/config.service';
import { LoggerService } from '@libs/logger/logger.service';
import { resolveIngredientMediaUrl } from '@libs/media/media-url.util';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

const HTTPS_PREFIX_PATTERN = /^https:\/\//i;

const AUTO_SORT_MODEL = LLM_DEFAULTS.background;

const UNREADABLE: LibraryAutoSortClassification = {
  confidence: 0,
  kind: 'other',
  reason: 'Could not read this image',
};

/** A carousel slide sits behind its cover; position 0 is the cover. */
const LATER_SLIDE = { position: { gt: 0 }, post: { isDeleted: false } };

/**
 * Library auto-sort (#13075): suggests a folder for each unfiled image the
 * brand uploaded or imported, then files the ones the member keeps.
 *
 * Suggest never moves anything. Free rules settle what they can, a cached
 * vision answer is reused, and only the rest reaches the vision model, at
 * most {@link LIBRARY_AUTO_SORT_MAX_VISION_CALLS} per click and billed to the
 * organization through `onBilling`. Apply and undo only ever touch unfiled
 * assets of the member's brand that the member may move: their own, or any
 * shared one for an organization admin.
 */
@Traced()
@Injectable()
export class LibraryAutoSortService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cache: CacheService,
    private readonly llm: LlmDispatcherService,
    private readonly mediaUrls: MediaUrlService,
    private readonly config: ConfigService,
    private readonly logger: LoggerService,
  ) {}

  async suggest(
    actor: LibraryAutoSortActor,
    onBilling: (credits: number) => void,
  ): Promise<ILibraryAutoSortSuggestion> {
    const candidates = await this.loadCandidates(actor);
    let creditsCharged = 0;
    const bill = (credits: number) => {
      creditsCharged += credits;
      onBilling(credits);
    };

    const pending: LibraryAutoSortCandidate[] = [];
    const classified: LibraryAutoSortClassified[] = [];
    for (const candidate of candidates) {
      const rule = classifyLibraryAssetByRule(candidate);
      if (rule) classified.push({ ...rule, candidate, source: 'rule' });
      else pending.push(candidate);
    }

    const cached = await Promise.all(
      pending.map((candidate) => this.readCached(actor, candidate)),
    );
    const misses: LibraryAutoSortCandidate[] = [];
    pending.forEach((candidate, index) => {
      const hit = cached[index];
      if (hit) classified.push({ ...hit, candidate, source: 'cache' });
      else misses.push(candidate);
    });

    const readable = misses.filter((candidate) => candidate.sourceUrl);
    const unreadable = misses.filter((candidate) => !candidate.sourceUrl);
    const toVision = readable.slice(0, LIBRARY_AUTO_SORT_MAX_VISION_CALLS);
    const remaining = readable.length - toVision.length;

    const limit = createConcurrencyLimit(LIBRARY_AUTO_SORT_VISION_CONCURRENCY);
    const answers = await Promise.all(
      toVision.map((candidate) =>
        limit(() => this.classifyWithVision(actor, candidate, bill)),
      ),
    );
    toVision.forEach((candidate, index) => {
      classified.push({ ...answers[index], candidate, source: 'vision' });
    });
    for (const candidate of unreadable) {
      classified.push({ ...UNREADABLE, candidate, source: 'rule' });
    }

    return {
      ...(await this.groupByFolder(actor, classified)),
      creditsCharged,
      remaining,
    };
  }

  async apply(
    actor: LibraryAutoSortActor,
    groups: readonly ILibraryAutoSortApplyGroup[],
  ): Promise<ILibraryAutoSortApplyResult> {
    const requestedIds = [
      ...new Set(groups.flatMap((group) => group.ingredientIds)),
    ];
    const movable = await this.findMovable(actor, requestedIds);
    const slidesByCover = await this.findUnfiledSlides(actor, [...movable]);
    const folders = await this.loadVisibleFolders(actor);
    const namedFolderIds = await this.findVisibleFolderIds(
      actor,
      groups.flatMap((group) => (group.folderId ? [group.folderId] : [])),
    );

    const moves: ILibraryAutoSortMove[] = [];
    const createdFolderIds: string[] = [];
    const claimed = new Set<string>();

    for (const group of groups) {
      const ids = group.ingredientIds.filter(
        (id) => movable.has(id) && !claimed.has(id),
      );
      if (ids.length === 0) continue;

      const folderId = await this.resolveTargetFolder(
        actor,
        group,
        folders,
        namedFolderIds,
        createdFolderIds,
      );
      if (!folderId) continue;

      const withSlides = new Set<string>();
      for (const id of ids) {
        withSlides.add(id);
        for (const slideId of slidesByCover.get(id) ?? []) {
          if (!claimed.has(slideId)) withSlides.add(slideId);
        }
      }
      const moveIds = [...withSlides];
      for (const id of moveIds) claimed.add(id);

      // Re-checks unfiled at write time: an asset filed since it was read stays put.
      await this.prisma.ingredient.updateMany({
        data: { folderId },
        where: {
          brandId: actor.brandId,
          folderId: null,
          id: { in: moveIds },
          isDeleted: false,
          organizationId: actor.organizationId,
        },
      });
      moves.push({ folderId, ingredientIds: moveIds });
    }

    if (moves.length > 0) await this.invalidateLibraryLists();

    return {
      createdFolderIds,
      moves,
      skippedIds: requestedIds.filter((id) => !claimed.has(id)),
    };
  }

  async undo(
    actor: LibraryAutoSortActor,
    request: ILibraryAutoSortUndoRequest,
  ): Promise<ILibraryAutoSortUndoResult> {
    const restoredIds: string[] = [];

    for (const move of request.moves) {
      const ids = [...new Set(move.ingredientIds)];
      if (ids.length === 0) continue;
      // Only what is still in the folder the sort put it in goes back.
      const stillFiled = await this.prisma.ingredient.findMany({
        select: { brandId: true, id: true, scope: true, userId: true },
        where: {
          brandId: actor.brandId,
          folderId: move.folderId,
          id: { in: ids },
          isDeleted: false,
          organizationId: actor.organizationId,
        },
      });
      const restore = [
        ...(await findManageableAssetIds(
          this.prisma,
          actor.organizationId,
          stillFiled,
          actor.editor,
        )),
      ];
      if (restore.length === 0) continue;
      await this.prisma.ingredient.updateMany({
        data: { folderId: null },
        where: {
          brandId: actor.brandId,
          folderId: move.folderId,
          id: { in: restore },
          isDeleted: false,
          organizationId: actor.organizationId,
        },
      });
      restoredIds.push(...restore);
    }

    const removedFolderIds = await this.removeEmptyCreatedFolders(
      actor,
      request.createdFolderIds,
    );

    if (restoredIds.length > 0) await this.invalidateLibraryLists();

    return { removedFolderIds, restoredIds };
  }

  private async loadCandidates(
    actor: LibraryAutoSortActor,
  ): Promise<LibraryAutoSortCandidate[]> {
    // Never bill for suggestions the member could not apply.
    const isAdmin = await isOrganizationAssetAdmin(
      this.prisma,
      actor.organizationId,
      actor.editor,
    );
    const rows = await this.prisma.ingredient.findMany({
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      select: {
        id: true,
        metadata: { select: { label: true, result: true } },
        personaId: true,
        s3Key: true,
        thumbnailKey: true,
      },
      take: LIBRARY_AUTO_SORT_MAX_CANDIDATES,
      where: {
        brandId: actor.brandId,
        category: {
          in: [IngredientCategory.IMAGE, IngredientCategory.IMAGE_EDIT],
        },
        folderId: null,
        isDeleted: false,
        organizationId: actor.organizationId,
        origin: { in: [IngredientOrigin.UPLOADED, IngredientOrigin.IMPORTED] },
        postLinks: { none: LATER_SLIDE },
        ...(isAdmin ? {} : { userId: actor.userId }),
      },
    });

    const references = await this.findCharacterReferences(
      actor,
      rows.map((row) => row.id),
    );

    return rows.map((row) => {
      const sourceUrl = resolveIngredientMediaUrl(
        { metadata: row.metadata, s3Key: row.s3Key },
        this.config.cdnUrl,
      );
      const isHttps = Boolean(
        sourceUrl && HTTPS_PREFIX_PATTERN.test(sourceUrl),
      );
      const thumbnailUrl = row.thumbnailKey
        ? this.mediaUrls.buildUrl(row.thumbnailKey)
        : isHttps && sourceUrl
          ? this.mediaUrls.buildUrlFromAbsolute(sourceUrl)
          : null;
      return {
        id: row.id,
        isCharacterReference: Boolean(row.personaId) || references.has(row.id),
        label: row.metadata?.label ?? null,
        sourceUrl: isHttps && sourceUrl ? sourceUrl : null,
        thumbnailUrl,
      };
    });
  }

  /** Images a live character of this brand uses as its avatar or a reference. */
  private async findCharacterReferences(
    actor: LibraryAutoSortActor,
    ids: readonly string[],
  ): Promise<Set<string>> {
    if (ids.length === 0) return new Set();
    const personas = await this.prisma.persona.findMany({
      orderBy: { id: 'asc' },
      select: {
        avatarIngredientId: true,
        references: {
          select: { ingredientId: true },
          where: { ingredientId: { in: [...ids] } },
        },
      },
      where: {
        brandId: actor.brandId,
        isDeleted: false,
        OR: [
          { avatarIngredientId: { in: [...ids] } },
          { references: { some: { ingredientId: { in: [...ids] } } } },
        ],
        organizationId: actor.organizationId,
      },
      take: LIBRARY_AUTO_SORT_MAX_PERSONAS,
    });
    const used = new Set<string>();
    for (const persona of personas) {
      if (persona.avatarIngredientId) used.add(persona.avatarIngredientId);
      for (const reference of persona.references) {
        used.add(reference.ingredientId);
      }
    }
    return used;
  }

  private async readCached(
    actor: LibraryAutoSortActor,
    candidate: LibraryAutoSortCandidate,
  ): Promise<LibraryAutoSortClassification | null> {
    if (!candidate.sourceUrl) return null;
    const value = await this.cache.get<unknown>(
      buildLibraryAutoSortCacheKey(
        actor.organizationId,
        candidate.id,
        candidate.sourceUrl,
      ),
    );
    const parsed = libraryAutoSortClassificationSchema.safeParse(value);
    return parsed.success ? parsed.data : null;
  }

  private async classifyWithVision(
    actor: LibraryAutoSortActor,
    candidate: LibraryAutoSortCandidate,
    bill: (credits: number) => void,
  ): Promise<LibraryAutoSortClassification> {
    const sourceUrl = candidate.sourceUrl;
    if (!sourceUrl) return UNREADABLE;
    // The thumbnail is enough to tell what an image is, and costs fewer tokens.
    const imageUrl =
      candidate.thumbnailUrl ?? this.mediaUrls.buildUrlFromAbsolute(sourceUrl);

    try {
      const answer = await this.llm.completeStructured(
        {
          max_tokens: LIBRARY_AUTO_SORT_MAX_TOKENS,
          messages: [
            { content: LIBRARY_AUTO_SORT_SYSTEM_PROMPT, role: 'system' },
            {
              content: [
                {
                  text: candidate.label
                    ? `File name: ${candidate.label.slice(0, 120)}`
                    : 'No file name.',
                  type: 'text',
                },
                { image_url: { url: imageUrl }, type: 'image_url' },
              ],
              role: 'user',
            },
          ],
          model: AUTO_SORT_MODEL,
          onAttempt: (response) => {
            bill(calculateReportedTextCredits(AUTO_SORT_MODEL, response.usage));
          },
          schema: libraryAutoSortClassificationSchema,
          schemaName: LIBRARY_AUTO_SORT_CLASSIFICATION_SCHEMA_NAME,
          temperature: 0,
        },
        actor.organizationId,
        { brandId: actor.brandId },
      );
      await this.cache.set(
        buildLibraryAutoSortCacheKey(
          actor.organizationId,
          candidate.id,
          sourceUrl,
        ),
        answer,
        { ttl: LIBRARY_AUTO_SORT_CACHE_TTL_SECONDS },
      );
      return answer;
    } catch (error: unknown) {
      this.logger.warn('Library auto-sort could not classify an image', {
        error: error instanceof Error ? error.message : String(error),
        ingredientId: candidate.id,
        organizationId: actor.organizationId,
      });
      return UNREADABLE;
    }
  }

  private async groupByFolder(
    actor: LibraryAutoSortActor,
    classified: readonly LibraryAutoSortClassified[],
  ): Promise<Pick<ILibraryAutoSortSuggestion, 'groups' | 'unsorted'>> {
    const folders = await this.loadVisibleFolders(actor);
    const groups = new Map<string, ILibraryAutoSortGroup>();
    const unsorted: ILibraryAutoSortItem[] = [];

    for (const entry of classified) {
      const item: ILibraryAutoSortItem = {
        confidence: entry.confidence,
        id: entry.candidate.id,
        kind: entry.kind,
        reason: entry.reason,
        source: entry.source,
        thumbnailUrl: entry.candidate.thumbnailUrl,
      };
      if (!isFiledLibraryAutoSortKind(entry)) {
        unsorted.push(item);
        continue;
      }
      let group = groups.get(entry.kind);
      if (!group) {
        const label = getLibraryAutoSortFolderLabel(entry.kind);
        const folder = findLibraryAutoSortFolder(folders, label);
        group = {
          folderId: folder?.id ?? null,
          folderLabel: folder?.label ?? label,
          items: [],
          kind: entry.kind,
        };
        groups.set(entry.kind, group);
      }
      group.items.push(item);
    }

    return {
      groups: LIBRARY_AUTO_SORT_KINDS.flatMap((kind) => {
        const group = groups.get(kind);
        return group ? [group] : [];
      }),
      unsorted,
    };
  }

  private loadVisibleFolders(actor: LibraryAutoSortActor) {
    return this.prisma.folder.findMany({
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      select: { brandId: true, id: true, label: true },
      take: LIBRARY_AUTO_SORT_MAX_FOLDERS,
      where: scopedWhere(actor.organizationId, {
        OR: buildFolderScope(actor.organizationId, actor.brandId),
      }),
    });
  }

  /** The named folders the member can see; any other id is refused. */
  private async findVisibleFolderIds(
    actor: LibraryAutoSortActor,
    ids: readonly string[],
  ): Promise<Set<string>> {
    if (ids.length === 0) return new Set();
    const rows = await this.prisma.folder.findMany({
      select: { id: true },
      where: scopedWhere(actor.organizationId, {
        id: { in: [...new Set(ids)] },
        OR: buildFolderScope(actor.organizationId, actor.brandId),
      }),
    });
    return new Set(rows.map((row) => row.id));
  }

  /** Requested assets the member may file: unfiled, live, in their brand, theirs to move. */
  private async findMovable(
    actor: LibraryAutoSortActor,
    ids: readonly string[],
  ): Promise<Set<string>> {
    if (ids.length === 0) return new Set();
    const rows = await this.prisma.ingredient.findMany({
      select: { brandId: true, id: true, scope: true, userId: true },
      where: {
        brandId: actor.brandId,
        folderId: null,
        id: { in: [...ids] },
        isDeleted: false,
        organizationId: actor.organizationId,
      },
    });
    return findManageableAssetIds(
      this.prisma,
      actor.organizationId,
      rows,
      actor.editor,
    );
  }

  /**
   * The unfiled later slides of each cover's carousels, so a carousel moves as
   * the one tile the member reviewed.
   */
  private async findUnfiledSlides(
    actor: LibraryAutoSortActor,
    coverIds: readonly string[],
  ): Promise<Map<string, string[]>> {
    const slidesByCover = new Map<string, string[]>();
    if (coverIds.length === 0) return slidesByCover;
    const coverLinks = await this.prisma.postIngredient.findMany({
      orderBy: { id: 'asc' },
      select: { ingredientId: true, postId: true },
      take: LIBRARY_AUTO_SORT_MAX_CAROUSEL_LINKS,
      where: {
        ingredientId: { in: [...coverIds] },
        organizationId: actor.organizationId,
        position: 0,
      },
    });
    if (coverLinks.length === 0) return slidesByCover;

    const livePosts = await this.prisma.post.findMany({
      select: { id: true },
      where: {
        id: { in: [...new Set(coverLinks.map((link) => link.postId))] },
        isDeleted: false,
        organizationId: actor.organizationId,
      },
    });
    if (livePosts.length === 0) return slidesByCover;

    const slideLinks = await this.prisma.postIngredient.findMany({
      orderBy: { id: 'asc' },
      select: { ingredientId: true, postId: true },
      take: LIBRARY_AUTO_SORT_MAX_CAROUSEL_LINKS,
      where: {
        organizationId: actor.organizationId,
        position: { gt: 0 },
        postId: { in: livePosts.map((post) => post.id) },
      },
    });
    if (slideLinks.length === 0) return slidesByCover;

    const slides = await this.prisma.ingredient.findMany({
      select: { brandId: true, id: true, scope: true, userId: true },
      where: {
        brandId: actor.brandId,
        folderId: null,
        id: { in: [...new Set(slideLinks.map((link) => link.ingredientId))] },
        isDeleted: false,
        organizationId: actor.organizationId,
      },
    });
    const movableSlides = await findManageableAssetIds(
      this.prisma,
      actor.organizationId,
      slides,
      actor.editor,
    );

    for (const cover of coverLinks) {
      const coverSlides = slideLinks
        .filter(
          (link) =>
            link.postId === cover.postId &&
            movableSlides.has(link.ingredientId),
        )
        .map((link) => link.ingredientId);
      if (coverSlides.length === 0) continue;
      slidesByCover.set(cover.ingredientId, [
        ...(slidesByCover.get(cover.ingredientId) ?? []),
        ...coverSlides,
      ]);
    }
    return slidesByCover;
  }

  /**
   * The folder a group files into: a named folder the member can see, or the
   * visible folder with that label, or a new brand folder with that label.
   */
  private async resolveTargetFolder(
    actor: LibraryAutoSortActor,
    group: ILibraryAutoSortApplyGroup,
    folders: Array<{ brandId: string | null; id: string; label: string }>,
    namedFolderIds: ReadonlySet<string>,
    createdFolderIds: string[],
  ): Promise<string | null> {
    if (group.folderId) {
      return namedFolderIds.has(group.folderId) ? group.folderId : null;
    }
    const label = group.label?.trim();
    if (!label) return null;

    const existing = findLibraryAutoSortFolder(folders, label);
    if (existing) return existing.id;

    const created = await this.prisma.folder.create({
      data: {
        brandId: actor.brandId,
        label,
        organizationId: actor.organizationId,
        userId: actor.userId,
      },
      select: { brandId: true, id: true, label: true },
    });
    folders.push(created);
    createdFolderIds.push(created.id);
    return created.id;
  }

  /** Removes the folders this sort created, once undo has left them empty. */
  private async removeEmptyCreatedFolders(
    actor: LibraryAutoSortActor,
    folderIds: readonly string[],
  ): Promise<string[]> {
    if (folderIds.length === 0) return [];
    const empty = await this.prisma.folder.findMany({
      select: { id: true },
      where: {
        brandId: actor.brandId,
        children: { none: { isDeleted: false } },
        id: { in: [...new Set(folderIds)] },
        ingredients: { none: { isDeleted: false } },
        isDeleted: false,
        organizationId: actor.organizationId,
      },
    });
    const ids = empty.map((folder) => folder.id);
    if (ids.length === 0) return [];
    await this.prisma.folder.updateMany({
      data: { isDeleted: true },
      where: {
        brandId: actor.brandId,
        id: { in: ids },
        isDeleted: false,
        organizationId: actor.organizationId,
      },
    });
    return ids;
  }

  private async invalidateLibraryLists(): Promise<void> {
    try {
      await this.cache.invalidateByTags(['ingredients']);
    } catch (error: unknown) {
      this.logger.warn('Library auto-sort could not invalidate list caches', {
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }
}
