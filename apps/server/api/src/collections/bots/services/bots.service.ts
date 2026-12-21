import {
  assertYoutubeAvailable,
  isYoutubeHiddenFrom,
  isYoutubePlatform,
} from '@api/action-origin/youtube-app-only.policy';
import { CreateBotDto } from '@api/collections/bots/dto/create-bot.dto';
import { UpdateBotDto } from '@api/collections/bots/dto/update-bot.dto';
import type { BotDocument } from '@api/collections/bots/schemas/bot.schema';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { BaseService } from '@api/shared/services/base/base.service';
import { pickDefinedFields } from '@api/shared/utils/object/pick-defined-fields.util';
import { scopedWhere } from '@api/tenancy/scoped-where';
import type { PopulateOption } from '@genfeedai/contracts/interfaces';
import { LoggerService } from '@libs/logger/logger.service';
import { getTenantContext } from '@libs/prisma/tenant-context';
import { Traced } from '@libs/tracing/traced';
import { BadRequestException, Injectable } from '@nestjs/common';

const BOT_CREATE_SCALAR_FIELDS = [
  'brandId',
  'category',
  'label',
  'organizationId',
  'platforms',
  'settings',
  'status',
  'targets',
  'userId',
] as const;

const BOT_UPDATE_SCALAR_FIELDS = [
  'category',
  'isDeleted',
  'label',
  'platforms',
  'settings',
  'status',
  'targets',
] as const;

const BOT_CONFIG_FIELDS = [
  'description',
  'engagementSettings',
  'livestreamSettings',
  'monitoringSettings',
  'publishingSettings',
] as const;

type BotOwnershipInput = {
  brandId?: string;
  organizationId?: string;
  userId?: string;
};

type BotPlatformFields = {
  platforms?: unknown;
  targets?: unknown;
};

/**
 * A bot belongs to YouTube when it lists YouTube among its platforms or has a
 * YouTube target. Such a bot stays inside the Genfeed app.
 */
function isYoutubeBot(bot: BotPlatformFields): boolean {
  if (Array.isArray(bot.platforms) && bot.platforms.some(isYoutubePlatform)) {
    return true;
  }
  return (
    Array.isArray(bot.targets) &&
    bot.targets.some(
      (target: unknown) =>
        typeof target === 'object' &&
        target !== null &&
        isYoutubePlatform((target as { platform?: unknown }).platform),
    )
  );
}

type BotCreateInput = CreateBotDto & BotOwnershipInput;
type BotUpdateInput = Partial<UpdateBotDto>;

@Traced()
@Injectable()
export class BotsService extends BaseService<
  BotDocument,
  CreateBotDto,
  UpdateBotDto
> {
  constructor(
    public readonly prisma: PrismaService,
    public readonly logger: LoggerService,
  ) {
    super(prisma, 'bot', logger);
  }

  protected override normalizeDocument(document: unknown): BotDocument {
    const record = super.normalizeDocument(document) as Record<string, unknown>;
    const config =
      record.config !== null &&
      typeof record.config === 'object' &&
      !Array.isArray(record.config)
        ? (record.config as Record<string, unknown>)
        : {};

    return { ...config, ...record } as BotDocument;
  }

  /** A YouTube bot is refused to an outside caller; other bots read as usual. */
  override async findOne(
    params: Parameters<BaseService<BotDocument>['findOne']>[0],
    populate: Parameters<BaseService<BotDocument>['findOne']>[1] = [],
  ): Promise<BotDocument | null> {
    const bot = await super.findOne(params, populate);
    if (bot && isYoutubeHiddenFrom() && isYoutubeBot(bot)) {
      assertYoutubeAvailable();
    }
    return bot;
  }

  override create(
    input: BotCreateInput,
    populate: PopulateOption[] = [],
  ): Promise<BotDocument> {
    if (isYoutubeHiddenFrom() && isYoutubeBot(input)) {
      assertYoutubeAvailable();
    }
    if (!input.organizationId || !input.userId) {
      throw new BadRequestException(
        'Bot creation requires an organization and user id',
      );
    }

    return super.create(
      {
        ...pickDefinedFields(input, BOT_CREATE_SCALAR_FIELDS),
        config: pickDefinedFields(input, BOT_CONFIG_FIELDS),
      } as unknown as CreateBotDto,
      populate,
    );
  }

  override async patch(
    id: string,
    input: BotUpdateInput,
    populate: PopulateOption[] = [],
  ): Promise<BotDocument> {
    if (isYoutubeHiddenFrom()) {
      if (isYoutubeBot(input)) assertYoutubeAvailable();
      const stored = await this.findOneSelect(this.scopedBotWhere(id), {
        platforms: true,
        targets: true,
      });
      if (stored && isYoutubeBot(stored)) assertYoutubeAvailable();
    }
    const configPatch = pickDefinedFields(input, BOT_CONFIG_FIELDS);
    const hasConfigPatch = Object.keys(configPatch).length > 0;
    let config: Record<string, unknown> | undefined;

    if (hasConfigPatch) {
      // `super.patch` writes by id; resolve the pre-read under the request tenant.
      const existing = await this.findOneSelect(this.scopedBotWhere(id), {
        config: true,
      });
      if (!existing) {
        throw new NotFoundException('Bot', id);
      }

      config = {
        ...(existing.config ?? {}),
        ...configPatch,
      };
    }

    return super.patch(
      id,
      {
        ...pickDefinedFields(input, BOT_UPDATE_SCALAR_FIELDS),
        ...(config ? { config } : {}),
      } as unknown as Partial<UpdateBotDto>,
      populate,
    );
  }

  private scopedBotWhere(id: string) {
    const tenantOrganizationId = getTenantContext()?.organizationId;
    return tenantOrganizationId
      ? scopedWhere(tenantOrganizationId, { id })
      : { id };
  }
}
