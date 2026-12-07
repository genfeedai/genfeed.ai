import { VoyagerService } from '@api/services/integrations/voyager/voyager.service';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { ByokProvider } from '@genfeedai/contracts';
import { applyOrgModelToggle } from '@genfeedai/helpers';
import { LoggerService } from '@libs/logger/logger.service';
import { platformTenantProof } from '@libs/prisma/platform-scope';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

/**
 * Turns the Voyager video models on for an organization that saved its own
 * Voyager key, and off again when it removes the key. The model rows are
 * platform rows that no organization sees by default (`isPublic: false`), so
 * the only per-organization write is the opt-in list in its settings.
 */
@Traced()
@Injectable()
export class VoyagerOrgModelsService {
  private readonly context = 'VoyagerOrgModelsService';

  constructor(
    private readonly prisma: PrismaService,
    private readonly voyager: VoyagerService,
    private readonly logger: LoggerService,
  ) {}

  /** Called after any BYOK key is saved; only a Voyager key changes the model list. */
  async onKeySaved(
    organizationId: string,
    provider: ByokProvider,
    apiKey: string,
  ): Promise<void> {
    if (provider === ByokProvider.VOYAGER)
      await this.enableForKey(organizationId, apiKey);
  }

  /** Called after any BYOK key is removed; only a Voyager key changes the model list. */
  async onKeyRemoved(
    organizationId: string,
    provider: ByokProvider,
  ): Promise<void> {
    if (provider === ByokProvider.VOYAGER)
      await this.disableAll(organizationId);
  }

  /** Opts in the models the key's plan can run; every other Voyager model stays off. */
  async enableForKey(organizationId: string, apiKey: string): Promise<void> {
    try {
      const available = new Set(
        await this.voyager.listAvailableModelIds(apiKey),
      );
      await this.apply(organizationId, (endpoint) => available.has(endpoint));
    } catch (error) {
      // The key is saved either way; the models can be opted in on the next save.
      this.logger.warn(
        `Voyager models were not opted in for ${organizationId}: ${error instanceof Error ? error.message : 'unknown error'}`,
        this.context,
      );
    }
  }

  /** Opts out every Voyager model. */
  async disableAll(organizationId: string): Promise<void> {
    await this.apply(organizationId, () => false);
  }

  private async apply(
    organizationId: string,
    isEnabled: (endpoint: string) => boolean,
  ): Promise<void> {
    const setting = await this.prisma.organizationSetting.findFirst({
      select: { disabledModelKeys: true, enabledModelKeys: true, id: true },
      where: { organizationId },
    });
    if (!setting) return;
    // sql-risk-audit: ignore unbounded-read -- One provider's rows from the model catalog (about fifty).
    const rows = await this.prisma.model.findMany({
      select: { endpoint: true, key: true },
      where: {
        AND: platformTenantProof(),
        isActive: true,
        isDeleted: false,
        organizationId: null,
        provider: 'voyager',
      },
    });
    let overrides = {
      disabledModelKeys: [...(setting.disabledModelKeys ?? [])],
      enabledModelKeys: [...(setting.enabledModelKeys ?? [])],
    };
    for (const row of rows) {
      overrides = applyOrgModelToggle(
        { isActive: true, isPublic: false, key: row.key, organizationId: null },
        organizationId,
        isEnabled(row.endpoint),
        overrides,
      );
    }
    await this.prisma.organizationSetting.update({
      data: overrides,
      where: { id: setting.id, organizationId },
    });
  }
}
