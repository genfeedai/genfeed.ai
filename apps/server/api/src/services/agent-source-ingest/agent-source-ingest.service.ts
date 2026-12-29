import { createHash } from 'node:crypto';
import { INGREDIENT_PROCESSING_TIMEOUT_ERROR } from '@api/collections/ingredients/constants/processing-timeout.constants';
import { resolveDefaultMediaScope } from '@api/collections/ingredients/utils/media-sharing.util';
import {
  AgentSourceDownloadService,
  AgentSourceImportPendingError,
} from '@api/services/agent-source-ingest/agent-source-download.service';
import type {
  AgentSourceIngestContext,
  AgentSourceIngestInput,
  SourceUrlImport,
  SourceUrlImportScope,
} from '@api/services/agent-source-ingest/agent-source-ingest.interface';
import { TRASH_PURGE_DELETE_WINDOW_MS } from '@api/services/trash-purge/trash-purge.constants';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { IngredientOrigin } from '@genfeedai/contracts';
import {
  IngredientCategory,
  IngredientStatus,
  MetadataExtension,
  Prisma,
} from '@genfeedai/prisma';
import { Traced } from '@libs/tracing/traced';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';

@Traced()
@Injectable()
export class AgentSourceIngestService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly downloader: AgentSourceDownloadService,
  ) {}

  async ingest(
    input: AgentSourceIngestInput,
    context: AgentSourceIngestContext,
  ): Promise<{ ingredientId: string }> {
    await this.assertThreadScope(context);
    if (Boolean(input.url?.trim()) === Boolean(input.ingredientId?.trim()))
      throw new BadRequestException(
        'Select exactly one source URL or Library ingredient.',
      );
    if (input.ingredientId) {
      return this.useExistingSource(input.ingredientId, input.kind, context);
    }
    const url = await this.downloader.normalizeUrl(input.url?.trim() ?? '');
    const digest = createHash('sha256')
      .update(
        JSON.stringify({
          organizationId: context.organizationId,
          brandId: context.brandId ?? null,
          userId: context.userId,
          threadId: context.threadId,
          url,
          kind: input.kind ?? null,
        }),
      )
      .digest('hex');
    return this.importUrl(
      {
        url,
        ingredientId: `c${digest.slice(0, 48)}`,
        sourceActionId: `agent-source:${digest}`,
        label: input.title?.trim().slice(0, 200) || 'Imported source',
        kind: input.kind,
        retryHint: 'Retry this source from the same thread.',
      },
      context,
      () => this.assertThreadScope(context),
    );
  }

  /**
   * Copies one media URL (checked as a safe destination here) into a Library
   * ingredient with a caller-chosen, deterministic id, so a repeat call reuses the finished copy, resumes a
   * queued extraction or retries a failed one instead of importing again.
   * `assertScope` runs again before the result is committed.
   */
  async importUrl(
    input: SourceUrlImport,
    scope: SourceUrlImportScope,
    assertScope: () => Promise<void> = async () => undefined,
  ): Promise<{ ingredientId: string }> {
    const { ingredientId } = input;
    const url = await this.downloader.normalizeUrl(input.url);
    const existing = await this.prisma.ingredient.findFirst({
      where: {
        id: ingredientId,
        organizationId: scope.organizationId,
        brandId: scope.brandId ?? null,
        isDeleted: false,
      },
      select: { id: true, status: true, generationStage: true },
    });
    if (existing?.status === IngredientStatus.UPLOADED) return { ingredientId };
    const pendingJobId =
      existing?.status === IngredientStatus.PROCESSING &&
      existing.generationStage?.startsWith('source-job:')
        ? existing.generationStage.slice('source-job:'.length)
        : undefined;
    if (existing && !pendingJobId) {
      const claim = await this.prisma.ingredient.updateMany({
        where: {
          id: ingredientId,
          organizationId: scope.organizationId,
          brandId: scope.brandId ?? null,
          isDeleted: false,
          status: IngredientStatus.FAILED,
        },
        data: {
          status: IngredientStatus.PROCESSING,
          generationError: null,
          generationStage: null,
        },
      });
      if (claim.count !== 1)
        throw new ConflictException(
          'This source import is already in progress. Reopen it instead of creating another import.',
        );
    } else if (!existing) {
      await this.createSourceIngredient(input, scope);
    }
    try {
      const artifact = await this.downloader.download(
        url,
        ingredientId,
        input.kind,
        scope,
        pendingJobId,
        async (jobId) => {
          const persisted = await this.prisma.ingredient.updateMany({
            where: {
              id: ingredientId,
              organizationId: scope.organizationId,
              brandId: scope.brandId ?? null,
              isDeleted: false,
              status: IngredientStatus.PROCESSING,
            },
            data: { generationStage: `source-job:${jobId}` },
          });
          if (persisted.count !== 1)
            throw new ConflictException(
              'Source import scope changed before extraction.',
            );
        },
      );
      await assertScope();
      await this.markUploaded(ingredientId, scope, {
        category: this.category(artifact.kind),
        s3Key: artifact.storageKey,
        fileSize: Math.round(artifact.size),
        generationError: null,
        metadata: {
          update: {
            extension: artifact.extension,
            width: Math.round(artifact.width),
            height: Math.round(artifact.height),
            duration: artifact.duration,
            size: Math.round(artifact.size),
            hasAudio: artifact.hasAudio,
          },
        },
      });
      return { ingredientId };
    } catch (error) {
      if (error instanceof AgentSourceImportPendingError) throw error;
      await this.prisma.ingredient.updateMany({
        where: {
          id: ingredientId,
          organizationId: scope.organizationId,
          brandId: scope.brandId ?? null,
          isDeleted: false,
          status: IngredientStatus.PROCESSING,
        },
        data: {
          status: IngredientStatus.FAILED,
          generationError: `Source import failed. ${input.retryHint}`,
        },
      });
      throw error;
    }
  }

  /**
   * Finishes an import that is still running (#9735). One the user cancelled
   * stays failed; one the processing-timeout cron failed still lands.
   */
  private async markUploaded(
    ingredientId: string,
    context: SourceUrlImportScope,
    data: Prisma.IngredientUpdateInput,
  ): Promise<void> {
    try {
      await this.prisma.ingredient.update({
        where: {
          id: ingredientId,
          organizationId: context.organizationId,
          brandId: context.brandId ?? null,
          isDeleted: false,
          OR: [
            { status: IngredientStatus.PROCESSING },
            {
              generationError: INGREDIENT_PROCESSING_TIMEOUT_ERROR,
              status: IngredientStatus.FAILED,
            },
          ],
        },
        data: { ...data, status: IngredientStatus.UPLOADED },
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2025'
      )
        throw new ConflictException(
          'This source import was stopped before it finished.',
        );
      throw error;
    }
  }

  private async createSourceIngredient(
    input: SourceUrlImport,
    context: SourceUrlImportScope,
  ): Promise<void> {
    try {
      await this.prisma.ingredient.create({
        data: {
          id: input.ingredientId,
          organization: { connect: { id: context.organizationId } },
          ...(context.brandId
            ? { brand: { connect: { id: context.brandId } } }
            : {}),
          user: { connect: { id: context.userId } },
          isDeleted: false,
          category: this.category(input.kind ?? 'video'),
          scope: resolveDefaultMediaScope({
            brandId: context.brandId,
            category: this.category(input.kind ?? 'video'),
          }),
          origin: IngredientOrigin.IMPORTED,
          status: IngredientStatus.PROCESSING,
          sourceActionId: input.sourceActionId,
          metadata: {
            create: {
              label: input.label,
              extension: MetadataExtension.MP4,
              isDeleted: false,
            },
          },
        },
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        if (await this.reviveDeletedSource(input.ingredientId, context)) return;
        throw new ConflictException(
          'This source import already exists, or its old files are still being deleted. Reopen it, or try again in 10 minutes.',
        );
      }
      throw error;
    }
  }

  /**
   * Imports again into the ingredient of the same source that was deleted from
   * the Library: its id is fixed, so a second row can never be added. Not while
   * the trash purge may still delete its files: it would delete the new one too.
   */
  private async reviveDeletedSource(
    ingredientId: string,
    context: SourceUrlImportScope,
  ): Promise<boolean> {
    const revived = await this.prisma.ingredient.updateMany({
      where: {
        id: ingredientId,
        organizationId: context.organizationId,
        brandId: context.brandId ?? null,
        isDeleted: true,
        OR: [
          { storagePurgedAt: null },
          {
            storagePurgedAt: {
              lt: new Date(Date.now() - TRASH_PURGE_DELETE_WINDOW_MS),
            },
          },
        ],
      },
      data: {
        isDeleted: false,
        status: IngredientStatus.PROCESSING,
        generationError: null,
        generationStage: null,
        storagePurgedAt: null,
        // The purge deletes the thumbnail with the other files.
        thumbnailKey: null,
      },
    });
    return revived.count === 1;
  }

  private async useExistingSource(
    ingredientId: string,
    kind: AgentSourceIngestInput['kind'],
    context: AgentSourceIngestContext,
  ): Promise<{ ingredientId: string }> {
    const scope = {
      organizationId: context.organizationId,
      brandId: context.brandId ?? null,
      isDeleted: false,
    };
    const source = await this.prisma.ingredient.findFirst({
      where: {
        ...scope,
        id: ingredientId,
        status: {
          in: [
            IngredientStatus.UPLOADED,
            IngredientStatus.GENERATED,
            IngredientStatus.VALIDATED,
          ],
        },
      },
      select: { id: true, category: true, cdnUrl: true, s3Key: true },
    });
    const categories =
      kind === 'audio'
        ? [
            IngredientCategory.AUDIO,
            IngredientCategory.VOICE,
            IngredientCategory.MUSIC,
          ]
        : kind
          ? [this.category(kind)]
          : [
              IngredientCategory.IMAGE,
              IngredientCategory.VIDEO,
              IngredientCategory.AUDIO,
              IngredientCategory.VOICE,
              IngredientCategory.MUSIC,
            ];
    if (
      !source ||
      !categories.includes(source.category) ||
      (!source.cdnUrl && !source.s3Key)
    )
      throw new ForbiddenException(
        'Source is not available in the active Library scope.',
      );
    return { ingredientId: source.id };
  }

  private category(
    kind: NonNullable<AgentSourceIngestInput['kind']>,
  ): IngredientCategory {
    return kind === 'image'
      ? IngredientCategory.IMAGE
      : kind === 'audio'
        ? IngredientCategory.AUDIO
        : IngredientCategory.VIDEO;
  }

  private async assertThreadScope(
    context: AgentSourceIngestContext,
  ): Promise<void> {
    const thread = await this.prisma.agentThread.findFirst({
      where: {
        id: context.threadId,
        organizationId: context.organizationId,
        userId: context.userId,
        brandId: context.brandId ?? null,
        isDeleted: false,
      },
      select: { id: true },
    });
    if (!thread)
      throw new ForbiddenException(
        'The active thread scope is no longer available.',
      );
  }
}
