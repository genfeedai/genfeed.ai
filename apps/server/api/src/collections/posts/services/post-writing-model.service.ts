import { BrandsService } from '@api/collections/brands/services/brands.service';
import { resolveEffectiveBrandAgentConfig } from '@api/collections/brands/utils/brand-agent-config-resolution.util';
import { OrganizationSettingsService } from '@api/collections/organization-settings/services/organization-settings.service';
import { scopedWhere } from '@api/index';
import { AgentChatModelRegistryService } from '@api/services/agent-orchestrator/agent-chat-model-registry.service';
import { LLM_DEFAULTS } from '@genfeedai/contracts/constants';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

/**
 * The model that writes posts for one account: the brand's override for the
 * platform, then the brand's model, then the organization's. With none saved,
 * posts use the content writing model, not the agent chat default (#12138).
 */
@Traced()
@Injectable()
export class PostWritingModelService {
  constructor(
    private readonly agentChatModelRegistry: AgentChatModelRegistryService,
    private readonly brandsService: BrandsService,
    private readonly organizationSettingsService: OrganizationSettingsService,
  ) {}

  async resolveModelKey(params: {
    brandId: string;
    organizationId: string;
    platform: string;
  }): Promise<string> {
    const { brandId, organizationId, platform } = params;
    const [brand, organizationSettings] = await Promise.all([
      this.brandsService.findOne(
        scopedWhere(organizationId, { id: brandId }),
        'none',
      ),
      this.organizationSettingsService.findOne({ organizationId }),
    ]);
    const { defaultModel } = resolveEffectiveBrandAgentConfig({
      brand,
      organizationSettings,
      platform,
    });
    return this.agentChatModelRegistry.resolveModelKey(
      defaultModel || LLM_DEFAULTS.contentWriting,
      undefined,
      organizationId,
    );
  }
}
