import {
  type BrandAccessActor,
  BrandAccessService,
} from '@api/authorization/brand-access/brand-access.service';
import { PromptsService } from '@api/collections/prompts/services/prompts.service';
import { SkillsService } from '@api/collections/skills/services/skills.service';
import { WorkflowsService } from '@api/collections/workflows/services/workflows.service';
import { WORKFLOW_TEMPLATES } from '@api/collections/workflows/templates/workflow-templates';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import { HandleErrors } from '@api/helpers/decorators/error-handler.decorator';
import { MarketplaceApiClient } from '@api/marketplace-integration/marketplace-api-client';
import { readWorkflowListingPayload } from '@api/marketplace-integration/workflow-listing-payload';
import {
  ListingType,
  PromptCategory,
  WorkflowTrigger,
} from '@genfeedai/contracts';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';

const WHITESPACE_RUNS_PATTERN = /\s+/g;

interface InstallResult {
  resourceId: string;
  resourceType: string;
  title: string;
}

/**
 * Prompt category mapping from marketplace prompt categories to PromptCategory enum.
 */
const PROMPT_CATEGORY_MAP: Record<string, PromptCategory> = {
  'image-generation': PromptCategory.PRESET_DESCRIPTION_IMAGE,
  'music-generation': PromptCategory.PRESET_DESCRIPTION_MUSIC,
  'video-generation': PromptCategory.PRESET_DESCRIPTION_VIDEO,
};

@Traced()
@Injectable()
export class MarketplaceInstallService {
  constructor(
    private readonly logger: LoggerService,
    private readonly marketplaceApiClient: MarketplaceApiClient,
    private readonly workflowsService: WorkflowsService,
    private readonly promptsService: PromptsService,
    private readonly skillsService: SkillsService,
    private readonly brandAccessService: BrandAccessService,
  ) {}

  /**
   * Install a listing the caller has bought into their workspace.
   *
   * The payload is read from a marketplace route that checks the buyer's own
   * signed token and a completed purchase, so a caller without a purchase
   * never receives the payload and nothing is created. A workflow needs
   * the brand it starts with, which must be one the caller can access.
   */
  @HandleErrors('install to workspace', 'marketplace-install')
  async installToWorkspace(
    listingId: string,
    actor: BrandAccessActor,
    buyerToken: string | undefined,
    brandId?: string,
  ): Promise<InstallResult> {
    if (!buyerToken) {
      throw new UnauthorizedException(
        'Sign in to Genfeed again to add marketplace items.',
      );
    }

    const result = await this.marketplaceApiClient.getInstallPayload(
      listingId,
      buyerToken,
    );

    switch (result.status) {
      case 'ok':
        break;
      case 'not-purchased':
        throw new ForbiddenException(
          'This item is not in your marketplace library.',
        );
      case 'not-found':
        throw new NotFoundException('Listing');
      case 'unauthorized':
        throw new UnauthorizedException(
          'Sign in to Genfeed again to add marketplace items.',
        );
      default:
        throw new ServiceUnavailableException(
          'The marketplace is unavailable. Try again in a moment.',
        );
    }

    const { downloadData, title, type } = result.payload;
    const { organizationId, userId } = actor;

    switch (type) {
      case ListingType.WORKFLOW:
        return this.installWorkflow(
          downloadData,
          listingId,
          title,
          actor,
          brandId,
        );

      case ListingType.PROMPT:
      case ListingType.PRESET:
        return this.installPrompt(downloadData, title, userId, organizationId);

      case ListingType.SKILL:
        return this.installSkill(
          downloadData,
          title,
          listingId,
          userId,
          organizationId,
        );

      default:
        throw new BadRequestException(`Unsupported listing type: ${type}`);
    }
  }

  private async installWorkflow(
    downloadData: Record<string, unknown>,
    listingId: string,
    title: string,
    actor: BrandAccessActor,
    brandId: string | undefined,
  ): Promise<InstallResult> {
    const { organizationId, userId } = actor;
    if (!brandId) {
      throw new BadRequestException('Choose a brand to add this workflow to.');
    }
    await this.brandAccessService.assert(actor, brandId);

    this.logger.log(
      `Installing workflow "${title}" for user ${userId}`,
      'MarketplaceInstallService',
    );

    const listing = readWorkflowListingPayload(downloadData);
    // A catalog workflow installs the pinned definition by its key, so the shop
    // and the app cannot differ; any other listing installs its own graph.
    const pinned =
      listing.key !== undefined &&
      Object.hasOwn(WORKFLOW_TEMPLATES, listing.key)
        ? WORKFLOW_TEMPLATES[listing.key]
        : undefined;
    const category = pinned?.category ?? listing.category;
    const icon = pinned?.icon ?? listing.icon;

    const workflow = await this.workflowsService.createWorkflow(
      userId,
      organizationId,
      {
        brandId,
        description: pinned?.description ?? listing.description,
        label: listing.name || title,
        metadata: {
          ...(category ? { category } : {}),
          createdFrom: 'marketplace',
          ...(icon ? { icon } : {}),
          sourceListingId: listingId,
          sourceType: 'marketplace-listing',
        },
        trigger: WorkflowTrigger.MANUAL,
        ...(pinned
          ? { templateId: listing.key }
          : {
              edges: listing.edges,
              inputVariables: listing.inputVariables,
              nodes: listing.nodes,
            }),
      },
    );

    return {
      resourceId: workflow.id.toString(),
      resourceType: 'workflow',
      title: workflow.label || title,
    };
  }

  private async installPrompt(
    downloadData: Record<string, unknown>,
    title: string,
    userId: string,
    organizationId: string,
  ): Promise<InstallResult> {
    this.logger.log(
      `Installing prompt "${title}" for user ${userId}`,
      'MarketplaceInstallService',
    );

    const category =
      PROMPT_CATEGORY_MAP[downloadData.category as string] ||
      PromptCategory.PRESET_DESCRIPTION_IMAGE;

    const template = (downloadData.template as string) || title;

    // `userId` is required by the prompts table and is the only filter
    // PromptsController.findAll applies for ownership — omitting it hides the
    // installed prompt from the installing user's list.
    const prompt = await this.promptsService.create({
      category,
      isFavorite: true,
      organizationId,
      original: template,
      userId,
    });

    return {
      resourceId: prompt.id.toString(),
      resourceType: 'prompt',
      title,
    };
  }

  private async installSkill(
    downloadData: Record<string, unknown>,
    title: string,
    listingId: string,
    userId: string,
    organizationId: string,
  ): Promise<InstallResult> {
    this.logger.log(
      `Installing skill "${title}" for user ${userId}`,
      'MarketplaceInstallService',
    );

    const slug =
      (downloadData.slug as string) ||
      title.toLowerCase().replace(WHITESPACE_RUNS_PATTERN, '-');

    const skill = await this.skillsService.createSkill(organizationId, {
      description: downloadData.description as string | undefined,
      files:
        (downloadData.files as Array<{ path: string; content: string }>) || [],
      slug,
      sourceListingId: listingId,
      title,
    } as unknown as Parameters<SkillsService['createSkill']>[1]);

    return {
      resourceId: skill.id.toString(),
      resourceType: 'skill',
      title,
    };
  }
}
