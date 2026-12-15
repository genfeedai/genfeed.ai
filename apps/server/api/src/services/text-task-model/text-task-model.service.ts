import { resolvePlatformOverride } from '@api/collections/brands/utils/brand-agent-config-resolution.util';
import { resolveGenerationDefaultModel } from '@api/helpers/utils/generation-defaults/generation-defaults.util';
import { scopedWhere } from '@api/index';
import { AgentChatModelRegistryService } from '@api/services/agent-orchestrator/agent-chat-model-registry.service';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { LLM_DEFAULTS } from '@genfeedai/contracts/constants';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

export type TextTask = 'copywriting' | 'rewriting';

export interface TextTaskModelScope {
  brandId?: string | null;
  /** A model picked for this run. It wins over every saved default. */
  explicit?: string | null;
  organizationId?: string | null;
  /** The brand's copywriting override for this platform wins over its default. */
  platform?: string | null;
}

const TEXT_TASKS = {
  copywriting: {
    field: 'defaultCopywritingModel',
    systemDefault: LLM_DEFAULTS.contentWriting,
  },
  rewriting: {
    field: 'defaultRewritingModel',
    systemDefault: LLM_DEFAULTS.productTextFallback,
  },
} as const satisfies Record<TextTask, { field: string; systemDefault: string }>;

/**
 * The text model that runs a content task: the one picked for this run, then
 * the brand's default, then the organization's, then the system's (#13313).
 * Callers resolve once and use the same key to price, run and bill the call.
 */
@Traced()
@Injectable()
export class TextTaskModelService {
  constructor(
    private readonly agentChatModelRegistry: AgentChatModelRegistryService,
    private readonly prisma: PrismaService,
  ) {}

  async resolve(task: TextTask, scope: TextTaskModelScope): Promise<string> {
    const { field, systemDefault } = TEXT_TASKS[task];
    const { brandId, organizationId, platform } = scope;
    const explicit = scope.explicit?.trim();
    const [brand, organization] =
      explicit || !organizationId
        ? [null, null]
        : await Promise.all([
            brandId
              ? this.prisma.brand.findFirst({
                  select: {
                    agentConfig: true,
                    defaultCopywritingModel: true,
                    defaultRewritingModel: true,
                  },
                  where: scopedWhere(organizationId, { id: brandId }),
                })
              : null,
            this.prisma.organizationSetting.findFirst({
              select: {
                defaultCopywritingModel: true,
                defaultRewritingModel: true,
              },
              where: { organizationId },
            }),
          ]);
    const platformDefault =
      task === 'copywriting' && platform
        ? resolvePlatformOverride(
            (brand?.agentConfig as { platformOverrides?: unknown } | null)
              ?.platformOverrides,
            platform,
          )?.defaultModel
        : undefined;

    return this.agentChatModelRegistry.resolveModelKey(
      resolveGenerationDefaultModel<string>({
        brandDefault: platformDefault || brand?.[field],
        explicit,
        organizationDefault: organization?.[field],
        systemDefault,
      }),
      undefined,
      organizationId,
    );
  }
}
