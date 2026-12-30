import { CredentialCryptoService } from '@api/collections/credentials/services/credential-crypto.service';
import { CreateIntegrationDto } from '@api/endpoints/integrations/dto/create-integration.dto';
import { UpdateIntegrationDto } from '@api/endpoints/integrations/dto/update-integration.dto';
import { scopedWhere } from '@api/index';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { findOrThrow } from '@api/shared/utils/find-or-throw/find-or-throw.util';
import {
  IntegrationPlatform,
  IntegrationStatus,
  MemberRole,
} from '@genfeedai/contracts';
import { REDIS_EVENTS } from '@genfeedai/integrations';
import {
  IntegrationPlatform as PrismaIntegrationPlatform,
  IntegrationStatus as PrismaIntegrationStatus,
  toPrismaJson,
} from '@genfeedai/prisma';
import { RedisService } from '@libs/redis/redis.service';
import { Traced } from '@libs/tracing/traced';
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  Optional,
} from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';

@Traced()
@Injectable()
export class IntegrationsService {
  private readonly logger = new Logger(IntegrationsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private eventEmitter: EventEmitter2,
    private readonly cryptoService: CredentialCryptoService,
    @Optional() private readonly redisService?: RedisService,
  ) {}

  private async assertReportBindingAuthor(
    config: CreateIntegrationDto['config'],
    organizationId: string,
    actorUserId?: string,
  ): Promise<void> {
    if (config?.agentReportBindings === undefined) return;
    if (
      !actorUserId ||
      config.agentReportBindings.some(
        (binding) => binding.userId !== actorUserId,
      )
    )
      throw new ForbiddenException(
        'Agent report bindings require the consenting user',
      );
    const member = await this.prisma.member.findFirst({
      where: scopedWhere(organizationId, {
        userId: actorUserId,
        isActive: true,
        user: { is: { isDeleted: false } },
      }),
      include: { role: true },
    });
    if (
      !member ||
      ![MemberRole.OWNER, MemberRole.ADMIN].includes(
        member.role.key as MemberRole,
      )
    )
      throw new ForbiddenException(
        'Only an organization owner or administrator can bind agent reports',
      );
    const brandIds = [
      ...new Set(config.agentReportBindings.map((binding) => binding.brandId)),
    ];
    if (brandIds.length > 0) {
      const brands = await this.prisma.brand.findMany({
        where: scopedWhere(organizationId, { id: { in: brandIds } }),
        select: { id: true },
      });
      if (brands.length !== brandIds.length)
        throw new ForbiddenException('Agent report brand is unavailable');
    }
  }

  async create(
    orgId: string,
    dto: CreateIntegrationDto,
    actorUserId?: string,
  ): Promise<Record<string, unknown>> {
    await this.assertReportBindingAuthor(dto.config, orgId, actorUserId);
    const platform = this.toPrismaPlatform(dto.platform);

    // Check if integration for this platform already exists
    const existing = await this.prisma.orgIntegration.findFirst({
      where: scopedWhere(orgId, { platform }),
      select: { id: true },
    });

    if (existing) {
      throw new BadRequestException(
        `${dto.platform} integration already exists for this organization`,
      );
    }

    const encryptedToken = this.cryptoService.encrypt(dto.botToken);

    const integration = await this.prisma.orgIntegration.create({
      data: {
        config: toPrismaJson(dto.config || {}),
        encryptedToken,
        organizationId: orgId,
        platform,
      },
    });

    // Emit Redis event for hot-reload
    await this.emitIntegrationEvent(REDIS_EVENTS.INTEGRATION_CREATED, {
      integrationId: integration.id,
      orgId,
      platform: dto.platform,
    });

    return this.toApiIntegration(integration);
  }

  async findAll(orgId: string): Promise<Record<string, unknown>[]> {
    const integrations = await this.prisma.orgIntegration.findMany({
      where: scopedWhere(orgId),
    });

    return integrations.map((integration) => ({
      ...this.toApiIntegration(integration),
      config: this.maskSecretConfig(
        integration.config as Record<string, unknown>,
      ),
      encryptedToken: '***MASKED***', // Never expose tokens
    }));
  }

  async findOne(
    orgId: string,
    integrationId: string,
  ): Promise<Record<string, unknown>> {
    const integration = await findOrThrow(
      this.prisma.orgIntegration,
      { where: scopedWhere(orgId, { id: integrationId }) },
      'Integration',
    );

    return {
      ...this.toApiIntegration(integration),
      config: this.maskSecretConfig(
        integration.config as Record<string, unknown>,
      ),
      encryptedToken: '***MASKED***',
    };
  }

  async findByPlatform(
    platform: IntegrationPlatform,
  ): Promise<Record<string, unknown>[]> {
    const prismaPlatform = this.toPrismaPlatform(platform);
    const integrations = await this.prisma.orgIntegration.findMany({
      where: {
        isDeleted: false,
        platform: prismaPlatform,
        status: PrismaIntegrationStatus.ACTIVE,
      },
    });

    // One unreadable token must not keep the other organizations' bots offline.
    return integrations.flatMap((integration) => {
      try {
        return [
          {
            ...this.toApiIntegration(integration),
            botToken: this.cryptoService.decrypt(integration.encryptedToken),
          },
        ];
      } catch (error: unknown) {
        this.logger.error(
          `Skipped integration ${integration.id}: its bot token cannot be read`,
          error instanceof Error ? error.stack : undefined,
        );
        return [];
      }
    });
  }

  async findOneByPlatform(
    platform: IntegrationPlatform,
    integrationId: string,
  ): Promise<Record<string, unknown>> {
    const prismaPlatform = this.toPrismaPlatform(platform);
    const integration = await findOrThrow(
      this.prisma.orgIntegration,
      {
        where: {
          id: integrationId,
          isDeleted: false,
          platform: prismaPlatform,
        },
      },
      'Integration',
      integrationId,
    );

    return {
      ...this.toApiIntegration(integration),
      botToken: this.cryptoService.decrypt(integration.encryptedToken),
    };
  }

  async update(
    orgId: string,
    integrationId: string,
    dto: UpdateIntegrationDto,
    actorUserId?: string,
  ): Promise<Record<string, unknown>> {
    await this.assertReportBindingAuthor(dto.config, orgId, actorUserId);
    const existing = await findOrThrow(
      this.prisma.orgIntegration,
      { where: scopedWhere(orgId, { id: integrationId }) },
      'Integration',
    );

    const updated = await this.prisma.orgIntegration.update({
      data: {
        ...(dto.botToken
          ? { encryptedToken: this.cryptoService.encrypt(dto.botToken) }
          : {}),
        ...(dto.config
          ? {
              config: toPrismaJson({
                ...(existing.config as Record<string, unknown>),
                ...dto.config,
              }),
            }
          : {}),
        ...(dto.status ? { status: this.toPrismaStatus(dto.status) } : {}),
      },
      where: scopedWhere(orgId, { id: integrationId }),
    });

    await this.emitIntegrationEvent(REDIS_EVENTS.INTEGRATION_UPDATED, {
      integrationId: updated.id,
      orgId,
      platform: this.toApiPlatform(updated.platform),
    });

    return {
      ...this.toApiIntegration(updated),
      config: this.maskSecretConfig(updated.config as Record<string, unknown>),
      encryptedToken: '***MASKED***',
    };
  }

  async remove(orgId: string, integrationId: string): Promise<void> {
    const existing = await findOrThrow(
      this.prisma.orgIntegration,
      { where: scopedWhere(orgId, { id: integrationId }) },
      'Integration',
    );

    await this.prisma.orgIntegration.update({
      data: { isDeleted: true },
      where: scopedWhere(orgId, { id: integrationId }),
    });

    await this.emitIntegrationEvent(REDIS_EVENTS.INTEGRATION_DELETED, {
      integrationId: existing.id,
      orgId,
      platform: this.toApiPlatform(existing.platform),
    });
  }

  private toPrismaPlatform(
    platform: IntegrationPlatform,
  ): (typeof PrismaIntegrationPlatform)[keyof typeof PrismaIntegrationPlatform] {
    const key =
      platform.toUpperCase() as keyof typeof PrismaIntegrationPlatform;
    return PrismaIntegrationPlatform[key];
  }

  private toPrismaStatus(
    status: IntegrationStatus,
  ): (typeof PrismaIntegrationStatus)[keyof typeof PrismaIntegrationStatus] {
    const key = status.toUpperCase() as keyof typeof PrismaIntegrationStatus;
    return PrismaIntegrationStatus[key];
  }

  private toApiIntegration(
    integration: Record<string, unknown>,
  ): Record<string, unknown> {
    return {
      ...integration,
      platform: this.toApiPlatform(integration['platform']),
      status: this.toApiStatus(integration['status']),
    };
  }

  /**
   * `orgIntegration.platform` / `.status` are Prisma enum columns, and the
   * domain `IntegrationPlatform` / `IntegrationStatus` mirror those labels
   * 1:1 — so the API wire format is the stored SCREAMING_SNAKE label verbatim.
   *
   * These used to lowercase, which stranded the value the moment the domain
   * enums were harmonized: the bot managers match Redis `integration:*` events
   * on `IntegrationPlatform.X`, so a lowercased `platform` silently skipped
   * every hot-reload, and `normalizeIntegration` typed a lowercase `status`
   * as an uppercase member.
   *
   * @see packages/contracts/__tests__/enums/prisma-parity.enum.test.ts
   */
  private toApiPlatform(platform: unknown): IntegrationPlatform {
    return String(platform) as IntegrationPlatform;
  }

  private toApiStatus(status: unknown): IntegrationStatus {
    return String(status) as IntegrationStatus;
  }

  /**
   * Redact sensitive config fields before returning integration data to clients.
   * Keeps non-secret fields intact for UI display purposes.
   */
  private maskSecretConfig(
    config: Record<string, unknown> | null | undefined,
  ): Record<string, unknown> {
    if (!config || typeof config !== 'object') {
      return {};
    }

    const secretKeys = new Set([
      'appToken',
      'apiKey',
      'apiSecret',
      'secret',
      'secretKey',
      'accessToken',
      'refreshToken',
      'clientSecret',
      'webhookSecret',
      'signingSecret',
      'privateKey',
      'password',
      'token',
    ]);

    const masked: Record<string, unknown> = {};

    for (const [key, value] of Object.entries(config)) {
      if (secretKeys.has(key)) {
        masked[key] = '***MASKED***';
      } else {
        masked[key] = value;
      }
    }

    return masked;
  }

  private async emitIntegrationEvent(
    event: string,
    payload: {
      orgId: string;
      platform: IntegrationPlatform;
      integrationId: string;
    },
  ): Promise<void> {
    this.eventEmitter.emit(event, payload);

    if (!this.redisService) {
      return;
    }

    try {
      await this.redisService.publish(event, payload);
    } catch (error) {
      this.logger.warn(
        `Failed to publish integration event to Redis: ${event}`,
        error instanceof Error ? error.message : String(error),
      );
    }
  }
}
