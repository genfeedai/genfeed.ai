import { resolvePlatformOverride } from '@api/collections/brands/utils/brand-agent-config-resolution.util';
import { PersonalDefaultModelService } from '@api/collections/models/services/personal-default-model.service';
import { findNonWritingModelKeys } from '@api/collections/models/utils/non-writing-models.util';
import { resolveGenerationDefaultModel } from '@api/helpers/utils/generation-defaults/generation-defaults.util';
import { scopedWhere } from '@api/index';
import { AgentChatModelRegistryService } from '@api/services/agent-orchestrator/agent-chat-model-registry.service';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import {
  isSavedChoice,
  LLM_DEFAULTS,
  readSavedChoice,
  resolveWritingChoiceModelKey,
} from '@genfeedai/contracts/constants';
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
  /**
   * Whose own default wins over the brand's. Left out for scheduled and shared
   * work, which follows the brand.
   */
  userId?: string | null;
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

/** The model a saved value runs today: the result it names, or the key itself. */
function toModelKey(saved: string | null | undefined): string | undefined {
  if (!isSavedChoice(saved)) return saved ?? undefined;
  const choiceId = readSavedChoice('post', saved);
  return choiceId && resolveWritingChoiceModelKey(choiceId);
}

/**
 * The text model that runs a content task: the one picked for this run, then
 * the member's own default, the brand's, the organization's, then the system's
 * (#13313).
 * Callers resolve once and use the same key to price, run and bill the call.
 */
@Traced()
@Injectable()
export class TextTaskModelService {
  constructor(
    private readonly agentChatModelRegistry: AgentChatModelRegistryService,
    private readonly prisma: PrismaService,
    private readonly personalDefaultModel: PersonalDefaultModelService,
  ) {}

  /**
   * The member's own default for a task, for callers that hand the run over as
   * an explicit model. Undefined without a member or a usable default.
   */
  async personalDefault(
    task: TextTask,
    scope: Pick<TextTaskModelScope, 'organizationId' | 'userId'>,
  ): Promise<string | undefined> {
    return this.writingModelKey(
      toModelKey(
        await this.personalDefaultModel.find(TEXT_TASKS[task].field, scope),
      ),
    );
  }

  /** `key`, unless it names a model that cannot write: then no default. */
  async writingModelKey(
    key: string | null | undefined,
  ): Promise<string | undefined> {
    const nonWriting = await findNonWritingModelKeys(this.prisma, [key]);
    return key && !nonWriting.has(key) ? key : undefined;
  }

  async resolve(task: TextTask, scope: TextTaskModelScope): Promise<string> {
    const { field, systemDefault } = TEXT_TASKS[task];
    const { brandId, organizationId, platform, userId } = scope;
    const explicit =
      (await this.writingModelKey(scope.explicit?.trim())) ||
      (await this.personalDefault(task, { organizationId, userId }));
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
    const brandKey = toModelKey(brand?.[field]);
    const organizationKey = toModelKey(organization?.[field]);
    const nonWriting = await findNonWritingModelKeys(this.prisma, [
      platformDefault,
      brandKey,
      organizationKey,
    ]);
    const writing = (key: string | undefined) =>
      key && !nonWriting.has(key) ? key : undefined;

    return this.agentChatModelRegistry.resolveModelKey(
      resolveGenerationDefaultModel<string>({
        brandDefault: writing(platformDefault) || writing(brandKey),
        explicit,
        organizationDefault: writing(organizationKey),
        systemDefault,
      }),
      undefined,
      organizationId,
    );
  }
}
