import { ApiKeysService } from '@api/collections/api-keys/services/api-keys.service';
import { BrandsService } from '@api/collections/brands/services/brands.service';
import { MembersService } from '@api/collections/members/services/members.service';
import { ModelRegistrationService } from '@api/collections/models/services/model-registration.service';
import type { ModelsService } from '@api/collections/models/services/models.service';
import { PersonalDefaultModelService } from '@api/collections/models/services/personal-default-model.service';
import type { OrganizationSettingsService } from '@api/collections/organization-settings/services/organization-settings.service';
import type { PostDocument } from '@api/collections/posts/post.schema';
import type { PostAccountGenerationService } from '@api/collections/posts/services/post-account-generation.service';
import type { PostDraftGenerationService } from '@api/collections/posts/services/post-draft-generation.service';
import { PostGenerationService } from '@api/collections/posts/services/post-generation.service';
import { PostThreadGenerationService } from '@api/collections/posts/services/post-thread-generation.service';
import { PostsService } from '@api/collections/posts/services/posts.service';
import { TemplatesService } from '@api/collections/templates/services/templates.service';
import type { ActivityRecorderService } from '@api/services/activity-recording/activity-recorder.service';
import { AgentChatModelRegistryService } from '@api/services/agent-orchestrator/agent-chat-model-registry.service';
import type { HarnessGenerationService } from '@api/services/harness/harness-generation.service';
import { OpenRouterService } from '@api/services/integrations/openrouter/services/openrouter.service';
import { ReplicateService } from '@api/services/integrations/replicate/services/replicate.service';
import type { NotificationsPublisherService } from '@api/services/notifications/publisher/notifications-publisher.service';
import { CrunPromptBuilder } from '@api/services/prompt-builder/builders/crun-prompt.builder';
import { ReplicatePromptBuilder } from '@api/services/prompt-builder/builders/replicate-prompt.builder';
import { PromptBuilderService } from '@api/services/prompt-builder/prompt-builder.service';
import { TextTaskModelService } from '@api/services/text-task-model/text-task-model.service';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import {
  createInMemoryPrisma,
  createInMemoryTables,
  type Row,
} from '@api/shared/testing/in-memory-tables';
import { CredentialPlatform, TargetExecutionState } from '@genfeedai/contracts';
import type { ConfigService } from '@libs/config/config.service';
import { createMockLogger } from '@libs/logger/logger.mock';
import type { HttpService } from '@nestjs/axios';
import { of } from 'rxjs';

export const ORG = 'org-1';
export const BRAND = 'brand-1';
export const MEMBER = 'user-1';
/** What the clock reads in these specs. */
export const NOW = new Date('2026-07-08T22:25:13.000Z');
/** The platform's own key at the text provider. */
export const PLATFORM_KEY = 'platform-key';

/** One request the text provider received. */
type TextRequest = {
  key: string;
  maxTokens: number;
  model: string;
  reasoning: unknown;
  system: string;
  temperature: number | undefined;
  user: string;
};

type ChatBody = {
  max_tokens: number;
  messages: Array<{ content: string; role: string }>;
  model: string;
  reasoning?: unknown;
  temperature?: number;
};

const RELATIONS = {
  post: {
    brand: { from: 'brandId', table: 'brand', to: 'id' },
    children: { from: 'id', isMany: true, table: 'post', to: 'parentId' },
    credential: { from: 'credentialId', table: 'credential', to: 'id' },
    ingredientLinks: {
      from: 'id',
      isMany: true,
      table: 'postIngredient',
      to: 'postId',
    },
    user: { from: 'userId', table: 'user', to: 'id' },
  },
  template: {
    metadata: { from: 'metadataId', table: 'templateMetadata', to: 'id' },
  },
} as const;

/** A dependency that no path of these specs reaches. */
const unused = <Service>(): Service => ({}) as unknown as Service;

/**
 * One organization with one brand and one member who works in it. Rewrites,
 * hooks and threads run on the real services down to the request that leaves
 * for the text provider, whose answers are fakes. Account runs, channel drafts
 * and the brand brief of a thread have their own specs and are fakes here.
 */
export function createPostGenerationWorld() {
  const tables = createInMemoryTables({ relations: RELATIONS });
  /** What the provider was asked, oldest first. */
  const requests: TextRequest[] = [];
  /** The provider's next answers; without one the request fails. */
  const answers: string[] = [];
  /** The live updates that were sent to open pages. */
  const updates: string[] = [];
  const warnings: string[] = [];
  const world = {
    /** Runs before each query, as `post.findFirst`; throw to make it fail. */
    onQuery: (_statement: string, _args: Row): void => {},
  };

  const prisma = createInMemoryPrisma(tables, {
    // Only row locks and advisory locks are raw SQL on these paths.
    methods: { $queryRaw: async () => [{ id: 'locked' }] },
    onQuery: (statement, args) => world.onQuery(statement, args),
  }) as unknown as PrismaService;
  const logger = createMockLogger({
    warn: (message: string) => {
      warnings.push(message);
    },
  });
  const config = {
    get: (key: string) =>
      key === 'OPENROUTER_API_KEY' ? PLATFORM_KEY : undefined,
  } as unknown as ConfigService;
  const http = {
    post: (
      _url: string,
      body: ChatBody,
      { headers }: { headers: { Authorization: string } },
    ) => {
      const said = (role: string) =>
        body.messages.find((message) => message.role === role)?.content ?? '';
      requests.push({
        key: headers.Authorization.replace('Bearer ', ''),
        maxTokens: body.max_tokens,
        model: body.model,
        reasoning: body.reasoning,
        system: said('system'),
        temperature: body.temperature,
        user: said('user'),
      });
      const content = answers.shift();
      if (content === undefined) throw new Error('The provider is down');
      return of({
        data: { choices: [{ message: { content } }], usage: { cost: 0.001 } },
      });
    },
  } as unknown as HttpService;

  const replicate = new ReplicateService(
    unused(),
    config,
    logger,
    new OpenRouterService(config, logger, http),
  );
  const templates = new TemplatesService(
    prisma,
    unused(),
    unused(),
    logger,
    unused(),
    replicate,
  );
  const prompts = new PromptBuilderService(
    logger,
    templates,
    new ReplicatePromptBuilder(config),
    new CrunPromptBuilder(),
  );
  const posts = new PostsService(prisma, logger, unused());
  const threads = new PostThreadGenerationService(
    {
      record: async (activity: Row) => tables.insert('activity', activity),
      update: async ({ id }: Row, changes: Row) => {
        await tables
          .model('activity')
          .update({ data: { key: changes.key }, where: { id } });
      },
    } as unknown as ActivityRecorderService,
    {
      formatBriefWithinBudget: (brief: string) => brief,
      resolveTextBrief: async ({ brandId }: { brandId: string }) =>
        `Brief of ${brandId}`,
    } as unknown as HarnessGenerationService,
    logger,
    posts,
    prompts,
    replicate,
    templates,
    {
      emit: async (path: string, { status }: { status: string }) => {
        updates.push(`${path} ${status}`);
      },
    } as unknown as NotificationsPublisherService,
  );
  const service = new PostGenerationService(
    new ApiKeysService(prisma, logger, config, unused(), unused(), unused()),
    new BrandsService(
      prisma,
      logger,
      unused(),
      unused(),
      unused(),
      unused(),
      unused(),
      unused(),
      unused(),
      unused(),
      unused(),
      unused(),
      unused(),
      unused(),
      unused(),
    ),
    new MembersService(prisma, logger, unused()),
    {
      quoteRecovery: async (...asked: unknown[]) => ({ quoted: asked }),
      recoverDraft: async (...asked: unknown[]) => ({ recovered: asked }),
      retry: async (...asked: unknown[]) => ({ retried: asked }),
      start: async (...asked: unknown[]) => [{ started: asked }],
    } as unknown as PostAccountGenerationService,
    {
      generateDraftText: async (...asked: unknown[]) => ({ drafted: asked }),
    } as unknown as PostDraftGenerationService,
    threads,
    posts,
    prompts,
    replicate,
    templates,
    new TextTaskModelService(
      new AgentChatModelRegistryService(prisma, logger),
      prisma,
      new PersonalDefaultModelService(
        new ModelRegistrationService(
          prisma,
          {
            resolveEnabledModelIds: async () =>
              tables.table('model').map(({ id }) => id),
          } as unknown as OrganizationSettingsService,
          logger,
          {
            findOne: async (where: Row) =>
              tables.model('model').findFirst({ where }),
          } as unknown as ModelsService,
        ),
        prisma,
      ),
    ),
    logger,
  );

  tables.insert('brand', { id: BRAND, label: 'Acme', organizationId: ORG });
  // Memberships that must never be mistaken for this one.
  tables.insert('member', {
    currentBrandId: 'foreign',
    organizationId: 'org-2',
    userId: MEMBER,
  });
  tables.insert('member', {
    currentBrandId: null,
    organizationId: ORG,
    userId: 'user-2',
  });
  tables.insert('member', {
    currentBrandId: BRAND,
    id: 'member-1',
    organizationId: ORG,
    userId: MEMBER,
  });

  return {
    /** The next answers of the text provider, in order. */
    answer: (...texts: string[]) => {
      answers.push(...texts);
    },
    requests,
    row: (table: string, id: string): Row => {
      const found = tables.table(table).find((row) => row.id === id);
      if (!found) throw new Error(`No ${table} ${id}`);
      return found;
    },
    /** The rows of a table, oldest first. */
    rows: (table: string): readonly Row[] => tables.table(table),
    seed: tables.insert,
    /** Adds a text model of the platform catalog. */
    seedModel: (key: string, columns: Row = {}) =>
      tables.insert('model', {
        capabilities: [],
        isActive: true,
        key,
        label: key,
        organizationId: null,
        ...columns,
      }),
    /** Saves a prompt template, for every organization unless it names one. */
    seedPrompt: (
      key: string,
      content: string,
      organizationId = null as string | null,
    ) =>
      tables.insert('template', {
        config: { content },
        isActive: true,
        key,
        organizationId,
        purpose: 'prompt',
      }),
    /** Saves an X post of the member. */
    seedPost: (id: string, columns: Row = {}): PostDocument =>
      tables.insert('post', {
        brandId: BRAND,
        description: 'We ship on Friday.',
        id,
        organizationId: ORG,
        platform: CredentialPlatform.TWITTER,
        targetExecutionState: TargetExecutionState.DRAFT,
        userId: MEMBER,
        ...columns,
      }) as unknown as PostDocument,
    service,
    updates,
    warnings,
    world,
  };
}

export type PostGenerationWorld = ReturnType<typeof createPostGenerationWorld>;
