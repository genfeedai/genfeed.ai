import { ModelsService } from '@api/collections/models/services/models.service';
import { baseModelKey } from '@api/collections/models/utils/model-key.util';
import { TemplateMetadataService } from '@api/collections/template-metadata/services/template-metadata.service';
import { TemplateUsageService } from '@api/collections/template-usage/services/template-usage.service';
import { CreateTemplateDto } from '@api/collections/templates/dto/create-template.dto';
import { SuggestTemplatesDto } from '@api/collections/templates/dto/suggest-templates.dto';
import { UpdateTemplateDto } from '@api/collections/templates/dto/update-template.dto';
import { UseTemplateDto } from '@api/collections/templates/dto/use-template.dto';
import type { TemplateDocument } from '@api/collections/templates/schemas/template.schema';
import { DEFAULT_TEXT_MODEL } from '@api/constants/default-text-model.constant';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import { HandleErrors } from '@api/helpers/decorators/error-handler.decorator';
import {
  calculateSettledTextCredits,
  type ReportedTextUsage,
} from '@api/helpers/utils/text-pricing/text-pricing.util';
import { scopedWhere } from '@api/index';
import { ReplicateService } from '@api/services/integrations/replicate/services/replicate.service';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { findOrThrow } from '@api/shared/utils/find-or-throw/find-or-throw.util';
import type { AggregatePaginateResult } from '@api/types/aggregate-paginate-result';
import {
  TEMPLATE_RANKING_SCHEMA_NAME,
  templateRankingSchema,
} from '@genfeedai/contracts/api-types/contracts';
import type {
  Prisma,
  Template as StoredTemplate,
  TemplateMetadata,
} from '@genfeedai/prisma';
import { LoggerService } from '@libs/logger/logger.service';
import {
  type PlatformTenantScopeArm,
  platformOrTenantScope,
  withPlatformTenantArm,
} from '@libs/prisma/platform-scope';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';
import type * as HandlebarsModule from 'handlebars';

const EXCESS_BLANK_LINES_PATTERN = /\n{3,}/g;
const UNDERSCORES_PATTERN = /_/g;
const WORD_INITIALS_PATTERN = /\b\w/g;

type Template = TemplateDocument;

const DEFAULT_TEMPLATES_PAGE_SIZE = 20;
const SUGGESTION_CANDIDATE_LIMIT = 50;

/**
 * The template placeholder grammar: `{{variable_name}}`.
 *
 * Returned fresh per call so each caller owns its own `lastIndex` — a shared
 * global regex leaks match position between `extractVariables` and
 * `fillVariables`.
 */
function templateVariablePattern(): RegExp {
  return /\{\{(\w+)\}\}/g;
}

function templateConfig(value: Prisma.JsonValue): Prisma.JsonObject {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value
    : {};
}

/**
 * Rows imported before the typed columns existed keep their category, active
 * flag and the like only inside `config`. A null column is "never written",
 * so it must not shadow the config value it would otherwise overwrite.
 */
function storedColumns<T extends object>(template: T): Partial<T> {
  return Object.fromEntries(
    Object.entries(template).filter(([, value]) => value !== null),
  ) as Partial<T>;
}

function toTemplateDocument(
  template: StoredTemplate & { metadata?: TemplateMetadata | null },
): TemplateDocument {
  return {
    ...templateConfig(template.config),
    ...storedColumns(template),
    ...(template.metadata
      ? {
          metadata: {
            ...templateConfig(template.metadata.data),
            ...template.metadata,
          },
        }
      : {}),
  } as TemplateDocument;
}

@Traced()
@Injectable()
export class TemplatesService {
  private handlebars: typeof HandlebarsModule | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly templateUsageService: TemplateUsageService,
    private readonly templateMetadataService: TemplateMetadataService,
    private readonly logger: LoggerService,
    private readonly modelsService: ModelsService,
    private readonly replicateService: ReplicateService,
  ) {}

  /**
   * Handlebars is large and only prompt rendering uses it, so it loads on the
   * first render instead of when the API bundle loads (boot heap budget, #11148).
   */
  private getHandlebars(): typeof HandlebarsModule {
    if (this.handlebars) {
      return this.handlebars;
    }
    const handlebars = require('handlebars') as typeof HandlebarsModule;
    this.registerHandlebarsHelpers(handlebars);
    this.handlebars = handlebars;
    return handlebars;
  }

  /**
   * Register custom Handlebars helpers
   */
  private registerHandlebarsHelpers(handlebars: typeof HandlebarsModule): void {
    handlebars.registerHelper(
      'ifAny',
      function (this: unknown, ...args: unknown[]) {
        const options = args[args.length - 1] as HandlebarsModule.HelperOptions;
        const values = args.slice(0, -1);

        for (const value of values) {
          if (value) {
            return options.fn(this);
          }
        }

        return options.inverse(this);
      },
    );
  }

  /**
   * Create a new template
   */
  @HandleErrors('create template', 'templates')
  async create(
    dto: CreateTemplateDto,
    organization?: string,
    userId?: string,
  ): Promise<Template> {
    this.logger.debug('Creating template', {
      label: dto.label,
      organization,
      purpose: dto.purpose,
    });

    const extractedVariables = this.extractVariables(dto.content);

    // Merge extracted with provided variables
    const variables = dto.variables || extractedVariables;

    // Validate key uniqueness for prompt templates
    if (dto.purpose === 'prompt' && dto.key) {
      // tenant-scope-ignore: organizationScope names the organization or the platform null with tenant proof; isDeleted is false
      const existing = await this.prisma.template.findFirst({
        where: {
          ...this.organizationScope(organization),
          isDeleted: false,
          key: dto.key,
          purpose: 'prompt',
        },
        select: { id: true },
      });
      if (existing) {
        throw new Error(`Template with key "${dto.key}" already exists`);
      }
    }

    const { content, description, tags, metadata, ...templateScalars } = dto;

    return this.prisma.$transaction(async (tx) => {
      const template = await tx.template.create({
        data: {
          ...templateScalars,
          config: {
            content,
            description,
            ...(tags !== undefined ? { tags } : {}),
          },
          createdById: userId,
          isActive:
            dto.isActive ?? (dto.purpose === 'prompt' ? true : undefined),
          organizationId: organization || null,
          variables: variables as Prisma.InputJsonValue,
          version: dto.version ?? (dto.purpose === 'prompt' ? 1 : undefined),
        },
      });

      const templateId = template.id;

      const savedMetadata = await this.templateMetadataService.create(
        templateId,
        {
          author: metadata?.author,
          compatiblePlatforms: metadata?.compatiblePlatforms,
          difficulty: metadata?.difficulty,
          estimatedTime: metadata?.estimatedTime,
          goals: metadata?.goals,
          license: metadata?.license,
          requiredFeatures: metadata?.requiredFeatures,
          version: metadata?.version,
        },
        tx,
      );

      this.logger.debug('Template created', { templateId });

      return toTemplateDocument({ ...template, metadata: savedMetadata });
    });
  }

  /**
   * Find all templates
   */
  async findAll(
    organization?: string,
    filters?: {
      purpose?: 'content' | 'prompt';
      key?: string;
      category?: string;
      categories?: string[];
      industries?: string[];
      platforms?: string[];
      scope?: string;
      isFeatured?: boolean;
      includeSystem?: boolean;
      search?: string;
      sort?: 'popular';
      limit?: number;
      page?: number;
    },
  ): Promise<AggregatePaginateResult<Template>> {
    const where: Prisma.TemplateWhereInput = {};

    if (filters?.purpose) where.purpose = filters.purpose;
    if (filters?.key) where.key = filters.key;
    if (filters?.category) where.category = filters.category;
    if (filters?.scope) where.scope = filters.scope;
    if (filters?.isFeatured !== undefined)
      where.isFeatured = filters.isFeatured;
    if (filters?.categories?.length) {
      where.categories = { hasSome: filters.categories };
    }
    if (filters?.industries?.length) {
      where.industries = { hasSome: filters.industries };
    }
    if (filters?.platforms?.length) {
      where.platforms = { hasSome: filters.platforms };
    }
    // Platform + organization rows are one `OR`, so the search nests under `AND`.
    const isSystemIncluded = Boolean(filters?.includeSystem && organization);
    if (filters?.search) {
      const searchMatch: Prisma.TemplateWhereInput[] = [
        { label: { contains: filters.search, mode: 'insensitive' } },
        {
          config: {
            path: ['description'],
            string_contains: filters.search,
            mode: 'insensitive',
          },
        },
      ];
      if (isSystemIncluded) where.AND = [{ OR: searchMatch }];
      else where.OR = searchMatch;
    }

    const page = filters?.page ?? 1;
    const limit = filters?.limit ?? DEFAULT_TEMPLATES_PAGE_SIZE;
    const isPopular = filters?.sort === 'popular';
    const listWhere: Prisma.TemplateWhereInput = {
      ...where,
      ...(isSystemIncluded
        ? platformOrTenantScope(organization)
        : this.organizationScope(organization)),
      isDeleted: false,
    };

    // tenant-scope-ignore: organizationScope names the organization or the platform null with tenant proof; isDeleted is false
    const resultsPromise = this.prisma.template.findMany({
      include: { metadata: true },
      // Popularity is `usageCount` (`rating` is not a stored column), so the
      // ranking is a database order, stable across pages.
      orderBy: isPopular
        ? [
            { usageCount: { nulls: 'last', sort: 'desc' } },
            { createdAt: 'desc' },
          ]
        : { createdAt: 'desc' },
      skip: (page - 1) * limit,
      take: limit,
      where: listWhere,
    });
    // tenant-scope-ignore: same scoped where as the page query above
    const totalPromise = this.prisma.template.count({ where: listWhere });
    const [results, totalDocs] = await Promise.all([
      resultsPromise,
      totalPromise,
    ]);

    const totalPages = Math.ceil(totalDocs / limit);
    return {
      docs: results.map(toTemplateDocument),
      hasNextPage: page < totalPages,
      hasPrevPage: page > 1,
      limit,
      nextPage: page < totalPages ? page + 1 : null,
      page,
      pagingCounter: (page - 1) * limit + 1,
      prevPage: page > 1 ? page - 1 : null,
      totalDocs,
      totalPages,
    };
  }

  /**
   * The organization a template call is scoped to. Platform templates (no
   * organization) are read inside a tenant request too, so the guard is told
   * whose request it is; `organizationId: null` still decides the rows.
   */
  private organizationScope(organization?: string): {
    AND?: PlatformTenantScopeArm[];
    organizationId: string | null;
  } {
    return withPlatformTenantArm({
      organizationId: organization ?? null,
    }) as { AND?: PlatformTenantScopeArm[]; organizationId: string | null };
  }

  /**
   * Find one template
   */
  async findOne(id: string, organization?: string): Promise<Template> {
    // Platform templates are readable by every tenant, like getPromptByKey.
    const where = {
      ...platformOrTenantScope(organization),
      id,
      isDeleted: false,
    };

    const template = await findOrThrow(
      this.prisma.template,
      {
        include: { metadata: true },
        where: where as Prisma.TemplateWhereInput,
      },
      'Template',
      id,
    );

    return toTemplateDocument(template);
  }

  /**
   * Update template
   */
  async update(
    id: string,
    dto: UpdateTemplateDto,
    organization?: string,
  ): Promise<Template> {
    const where = {
      ...this.organizationScope(organization),
      id,
      isDeleted: false,
    };

    return this.prisma.$transaction(async (tx) => {
      const existing = await findOrThrow(
        tx.template,
        { where: where as Prisma.TemplateWhereInput },
        'Template',
        id,
      );

      const { content, description, tags, metadata, variables, ...scalars } =
        dto;
      const hasConfigUpdate =
        content !== undefined ||
        description !== undefined ||
        tags !== undefined;
      // tenant-scope-ignore: where comes from organizationScope plus isDeleted false
      const result = await tx.template.update({
        data: {
          ...scalars,
          ...(variables !== undefined
            ? { variables: variables as Prisma.InputJsonValue }
            : {}),
          ...(hasConfigUpdate
            ? {
                config: {
                  ...templateConfig(existing.config),
                  ...(content !== undefined ? { content } : {}),
                  ...(description !== undefined ? { description } : {}),
                  ...(tags !== undefined ? { tags } : {}),
                },
              }
            : {}),
        },
        where,
      });
      if (metadata !== undefined) {
        const savedMetadata = await this.templateMetadataService.update(
          id,
          {
            ...metadata,
          },
          tx,
        );
        return toTemplateDocument({ ...result, metadata: savedMetadata });
      }
      return toTemplateDocument(result);
    });
  }

  /**
   * Delete template (soft delete)
   */
  async remove(id: string, organization?: string): Promise<void> {
    const where = {
      ...this.organizationScope(organization),
      id,
      isDeleted: false,
    };

    await findOrThrow(
      this.prisma.template,
      { where: where as Prisma.TemplateWhereInput },
      'Template',
      id,
    );

    // tenant-scope-ignore: where comes from organizationScope plus isDeleted false
    await this.prisma.template.update({
      data: { isDeleted: true },
      where,
    });
  }

  /**
   * Use template - fill in variables and generate content
   */
  async useTemplate(
    dto: UseTemplateDto,
    organization: string,
    userId?: string,
    onBilling?: (amount: number) => void,
    byokApiKeyOverride?: string,
  ): Promise<{
    generatedContent: string;
    template: Template;
  }> {
    try {
      this.logger.debug('Using template', {
        organization,
        templateId: dto.templateId,
      });

      const template = await this.findOne(dto.templateId, organization);

      let generatedContent = this.fillVariables(
        template.content ?? '',
        dto.variables,
      );

      // Apply AI tweaks if requested
      if (dto.additionalInstructions) {
        generatedContent = await this.applyAITweaks(
          generatedContent,
          dto.additionalInstructions,
          onBilling,
          byokApiKeyOverride,
        );
      }

      await this.trackUsage(
        dto.templateId,
        organization,
        generatedContent,
        dto.variables,
        userId,
      );

      // Increment usage count
      await this.prisma.template.update({
        data: { usageCount: { increment: 1 } },
        where: scopedWhere(organization, { id: dto.templateId }),
      });

      return {
        generatedContent,
        template,
      };
    } catch (error: unknown) {
      this.logger.error('Failed to use template', { error });
      throw error;
    }
  }

  /**
   * Suggest templates based on criteria
   */
  async suggestTemplates(
    dto: SuggestTemplatesDto,
    organization: string,
    onBilling?: (amount: number) => void,
    byokApiKeyOverride?: string,
  ): Promise<
    Array<{
      template: Template;
      score: number;
      reasons: string[];
    }>
  > {
    try {
      this.logger.debug('Suggesting templates', {
        category: dto.category,
        goal: dto.goal,
        organization,
      });

      // Candidate window for the AI ranking: the newest matches, not the whole table.
      const { docs: templates } = await this.findAll(organization, {
        category: dto.category,
        industries: dto.industry ? [dto.industry] : undefined,
        limit: SUGGESTION_CANDIDATE_LIMIT,
        platforms: dto.platform ? [dto.platform] : undefined,
      });

      if (templates.length === 0) {
        return [];
      }

      // Use AI to rank and suggest templates
      const suggestions = await this.rankTemplatesWithAI(
        templates,
        dto.goal,
        dto.keywords,
        onBilling,
        byokApiKeyOverride,
      );

      const limit = dto.limit || 5;
      return suggestions.slice(0, limit);
    } catch (error: unknown) {
      this.logger.error('Failed to suggest templates', { error });
      throw error;
    }
  }

  /**
   * Get prompt template by key
   * Returns null if template not found (expected behavior for fallback logic)
   */
  async getPromptByKey(
    key: string,
    organization?: string,
  ): Promise<TemplateDocument | null> {
    // First, check for org-specific override
    if (organization) {
      const orgPrompt = await this.prisma.template.findFirst({
        include: { metadata: true },
        where: scopedWhere(organization, {
          isActive: true,
          key,
          purpose: 'prompt',
        }),
      });

      if (orgPrompt) {
        return toTemplateDocument(orgPrompt);
      }
    }

    // Fall back to global prompt (returns null if not found)
    // tenant-scope-ignore: global prompt fallback: organizationId null with the tenant proof from withPlatformTenantArm; isDeleted is false
    const globalPrompt = await this.prisma.template.findFirst({
      include: { metadata: true },
      where: withPlatformTenantArm({
        isActive: true,
        isDeleted: false,
        key,
        organizationId: null,
        purpose: 'prompt',
      }),
    });

    return globalPrompt ? toTemplateDocument(globalPrompt) : null;
  }

  /**
   * Render prompt template with variables using Handlebars
   */
  renderPrompt(template: string, variables: Record<string, unknown>): string {
    try {
      const compiledTemplate = this.getHandlebars().compile(template);

      let rendered = compiledTemplate(variables);

      // Clean up multiple consecutive newlines (3+ newlines -> 2 newlines)
      rendered = rendered.replace(EXCESS_BLANK_LINES_PATTERN, '\n\n');

      // Trim any leading/trailing whitespace
      rendered = rendered.trim();

      return rendered;
    } catch (error: unknown) {
      this.logger.error('renderPrompt failed', {
        error,
        template,
        variables,
      });
      // Fallback to original template if rendering fails
      return template;
    }
  }

  /**
   * Get and render prompt in one call
   */
  async getRenderedPrompt(
    key: string,
    variables: Record<string, unknown>,
    organization?: string,
  ): Promise<string> {
    const promptDoc = await this.getPromptByKey(key, organization);
    if (!promptDoc || typeof promptDoc.content !== 'string') {
      throw new NotFoundException('Template', key);
    }
    return this.renderPrompt(promptDoc.content, variables);
  }

  /**
   * Update prompt metadata (success rate, usage count)
   */
  async updateMetadata(
    key: string,
    updates: {
      incrementUsage?: boolean;
      successRate?: number;
      averageQuality?: number;
    },
  ): Promise<void> {
    try {
      await this.templateMetadataService.updateByTemplateKey(key, updates);
    } catch (error: unknown) {
      this.logger.error('updateMetadata failed', {
        error,
        key,
      });
      // Don't throw - metadata update failure shouldn't break the flow
    }
  }

  /**
   * Private: Extract variables from template content
   */
  private extractVariables(content: string): Array<{
    name: string;
    label: string;
    description: string;
    type: 'text';
    required: boolean;
  }> {
    const regex = templateVariablePattern();
    const variables: Set<string> = new Set();
    let match: RegExpExecArray | null = regex.exec(content);

    while (match !== null) {
      variables.add(match[1]);
      match = regex.exec(content);
    }

    return Array.from(variables).map((name) => ({
      description: `Value for ${this.formatLabel(name)}`,
      label: this.formatLabel(name),
      name,
      required: true,
      type: 'text',
    }));
  }

  /**
   * Private: Format variable name to label
   */
  private formatLabel(name: string): string {
    return name
      .replace(UNDERSCORES_PATTERN, ' ')
      .replace(WORD_INITIALS_PATTERN, (l) => l.toUpperCase());
  }

  /**
   * Private: Fill variables in template
   */
  private fillVariables(
    content: string,
    variables: Record<string, string>,
  ): string {
    // Walk the placeholders that are actually in the template instead of
    // building one pattern per supplied key. Variable names come from the
    // request body, so interpolating them into a RegExp would let a caller
    // choose the pattern the server then runs over the template.
    //
    // The function form of `replace` also stops `$&`/`$1`/`$'` inside a
    // variable *value* from being re-read as replacement directives.
    //
    // A Map keeps the lookup off the prototype chain, so `{{constructor}}` and
    // `{{__proto__}}` resolve to nothing instead of to an inherited member.
    const supplied = new Map(Object.entries(variables));

    return content.replace(
      templateVariablePattern(),
      (placeholder: string, name: string) =>
        supplied.has(name) ? String(supplied.get(name) ?? '') : placeholder,
    );
  }

  /**
   * Private: Apply AI tweaks to generated content
   */
  private async applyAITweaks(
    content: string,
    instructions: string,
    onBilling?: (amount: number) => void,
    byokApiKeyOverride?: string,
  ): Promise<string> {
    const prompt = `Modify this content based on these instructions:

Content: "${content}"

Instructions: "${instructions}"

Return the modified content only, no explanation.`;

    const input = {
      max_completion_tokens: 2048,
      prompt,
    };
    const { text: result, usage } =
      await this.replicateService.generateTextCompletionWithUsage(
        DEFAULT_TEXT_MODEL,
        input,
        byokApiKeyOverride,
      );
    onBilling?.(await this.calculateDefaultTextCharge(input, result, usage));

    return result || content;
  }

  /**
   * Private: Rank templates with AI
   */
  private async rankTemplatesWithAI(
    templates: Template[],
    goal?: string,
    keywords?: string[],
    onBilling?: (amount: number) => void,
    byokApiKeyOverride?: string,
  ): Promise<
    Array<{
      template: Template;
      score: number;
      reasons: string[];
    }>
  > {
    const goalText = goal ? ` to achieve: "${goal}"` : '';
    const keywordsText = keywords?.length
      ? ` Keywords: ${keywords.join(', ')}`
      : '';

    const templateList = templates
      .map((t, i) => `${i + 1}. ${t.label}: ${t.description}`)
      .join('\n');

    const prompt = `Rank these templates${goalText}.${keywordsText}

Templates:
${templateList}

Give each ranked template its 0-based index in the list above, a 0-100 score
and the reasons it fits. Include the top 5 only.`;

    try {
      const result = await this.replicateService.generateStructuredTextSync(
        DEFAULT_TEXT_MODEL,
        {
          input: { max_completion_tokens: 1024 },
          onAttempt: async (attemptInput, output, usage) => {
            onBilling?.(
              await this.calculateDefaultTextCharge(
                attemptInput,
                output,
                usage,
              ),
            );
          },
          prompt,
          schema: templateRankingSchema,
          schemaName: TEMPLATE_RANKING_SCHEMA_NAME,
        },
        byokApiKeyOverride,
      );

      // The schema pins the index to a non-negative integer; it cannot know
      // how many templates this call ranked, so out-of-range entries are
      // dropped rather than shipped pointing at nothing.
      return result.rankings
        .filter((ranking) => ranking.index < templates.length)
        .map((ranking) => ({
          reasons: ranking.reasons,
          score: ranking.score,
          template: templates[ranking.index],
        }));
    } catch (error: unknown) {
      this.logger.error('AI ranking failed, using fallback', { error });

      // Fallback: sort by usage and rating
      return templates
        .sort((a, b) => {
          const scoreA = (a.usageCount ?? 0) * 0.7 + (a.rating ?? 0) * 0.3;
          const scoreB = (b.usageCount ?? 0) * 0.7 + (b.rating ?? 0) * 0.3;
          return scoreB - scoreA;
        })
        .slice(0, 5)
        .map((template) => ({
          reasons: ['Popular template', 'High usage count'],
          score: 75,
          template,
        }));
    }
  }

  private async calculateDefaultTextCharge(
    input: Record<string, unknown>,
    output: string,
    usage: ReportedTextUsage | undefined,
  ): Promise<number> {
    const model = await this.modelsService.findOne({
      key: baseModelKey(DEFAULT_TEXT_MODEL),
    });

    if (!model) {
      throw new Error(
        `Model pricing is not configured for ${DEFAULT_TEXT_MODEL}`,
      );
    }

    return calculateSettledTextCredits(model, input, output, usage);
  }

  /**
   * Private: Track template usage
   */
  private async trackUsage(
    templateId: string,
    organization: string,
    generatedContent: string,
    variables: Record<string, string>,
    userId?: string,
  ): Promise<void> {
    await this.templateUsageService.create({
      generatedContent,
      organization,
      template: templateId,
      user: userId,
      variables,
    });

    // Update metadata usage count
    await this.templateMetadataService.update(templateId, {
      lastUsed: new Date(),
      usageCount: await this.templateUsageService.countByTemplate(templateId),
    });
  }
}
