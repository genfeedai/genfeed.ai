import { BrandAccessService } from '@api/authorization/brand-access/brand-access.service';
import { MissingProviderKeyException } from '@api/helpers/exceptions/missing-provider-key/missing-provider-key.exception';
import { BrandValidationService } from '@api/services/brand-validation/brand-validation.service';
import { BrandValidationReceiptService } from '@api/services/brand-validation/brand-validation-receipt.service';
import type { BrandIdentitySnapshotService } from '@api/services/branded-generation-receipts/brand-identity-snapshot.service';
import { BrandedGenerationArtifactMaterialService } from '@api/services/branded-generation-receipts/branded-generation-artifact-material.service';
import { hashBrandIdentitySnapshotV1 } from '@api/services/branded-generation-receipts/branded-generation-hash.util';
import { BrandedGenerationPromptStoreService } from '@api/services/branded-generation-receipts/branded-generation-prompt-store.service';
import { BrandedGenerationReceiptAccessService } from '@api/services/branded-generation-receipts/branded-generation-receipt-access.service';
import { BrandedGenerationReceiptsService } from '@api/services/branded-generation-receipts/branded-generation-receipts.service';
import { BrandedTextGenerationService } from '@api/services/branded-text-generation/branded-text-generation.service';
import type { BrandedTextGenerationRequestV1 } from '@api/services/branded-text-generation/branded-text-generation.types';
import type { ContentHarnessService } from '@api/services/harness/harness.service';
import { HarnessGenerationService } from '@api/services/harness/harness-generation.service';
import type { OpenRouterService } from '@api/services/integrations/openrouter/services/openrouter.service';
import type { SkillRuntimeService } from '@api/services/skill-runtime/skill-runtime.service';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import {
  createInMemoryPrisma,
  createInMemoryTables,
  type Row,
} from '@api/shared/testing/in-memory-tables';
import { MemberRole } from '@genfeedai/contracts';
import type {
  BrandedGenerationInputV1,
  BrandedGenerationReceiptV1,
  BrandIdentitySnapshotV1,
} from '@genfeedai/contracts/interfaces/content/branded-generation.interface';
import { createMockLogger } from '@libs/logger/logger.mock';

export const ORG = 'org-a';
export const BRAND = 'brand-a';
export const USER = 'user-a';

export const INPUT: BrandedGenerationInputV1 = {
  actorId: USER,
  brandId: BRAND,
  candidateIndex: 0,
  contentType: 'post',
  format: 'text',
  generationParameters: { maxTokens: 500, temperature: 0.8 },
  knowledgeSourceIds: [],
  knowledgeSpaceIds: [],
  mode: 'approved_brand',
  model: 'openai/gpt-4o-mini',
  objective: 'engagement',
  organizationId: ORG,
  originalPrompt: 'Write one twitter post',
  platform: 'twitter',
  provider: 'openrouter',
  requestKey: 'request-1',
  schemaVersion: 1,
  surface: 'api',
};

const PRIVATE_LEARNING: BrandedTextGenerationRequestV1['privateLearning'] = {
  application: {
    privatePolicyApplied: false,
    reasonCodes: ['no_destination'],
    revalidatedAt: '2026-10-07T00:00:00.000Z',
    sharedReleaseApplied: false,
    status: 'unavailable',
  },
  configVersion: 'v1',
  mode: 'no_destination',
  synthetic: false,
};

function brandSnapshot(
  approval: 'approved' | 'provisional' = 'approved',
  revisionId = `revision-${approval}`,
): BrandIdentitySnapshotV1 {
  const evidenceHash = `sha256:${'a'.repeat(64)}`;
  const value: BrandIdentitySnapshotV1 = {
    approval,
    brandId: BRAND,
    contentHash: evidenceHash,
    diagnostics: [],
    generationRules: {
      assets: [],
      avoid: [],
      evidence: [
        {
          contentHash: evidenceHash,
          id: 'e',
          label: 'Owner',
          sourceId: 'source',
          sourceType: 'manual',
          sourceVersion: 2,
        },
      ],
      examples: [],
      facts: [],
      mandatory: [],
      palette: [],
      schemaVersion: 1,
      typography: [],
    },
    identity: {
      description: 'Description',
      language: 'en',
      name: 'Summit Outdoor',
      positioning: 'Position',
    },
    organizationId: ORG,
    resolvedAt: '2026-10-01T00:00:00.000Z',
    revisionId,
    revisionVersion: 1,
    schemaVersion: 1,
    voice: {
      audience: ['Founders'],
      avoid: [],
      messagingPillars: ['Useful'],
      sample: 'Sample',
      style: 'Plain',
      tone: 'Direct',
      values: ['Clarity'],
    },
  };
  return { ...value, contentHash: hashBrandIdentitySnapshotV1(value) };
}

/**
 * Branded text generation on the real receipt store, prompt store, brand
 * access, harness compiler and validator, over in-memory tables. The text
 * model is outside and faked, as are the stored brand revisions and the skill
 * library.
 */
export function createBrandedTextWorld() {
  const tables = createInMemoryTables({
    relations: {
      member: {
        brands: {
          from: 'id',
          isMany: true,
          table: 'memberBrand',
          to: 'memberId',
        },
        organization: {
          from: 'organizationId',
          table: 'organization',
          to: 'id',
        },
        role: { from: 'roleId', table: 'role', to: 'id' },
      },
      post: {
        children: { from: 'id', isMany: true, table: 'post', to: 'parentId' },
        ingredientLinks: {
          from: 'id',
          isMany: true,
          table: 'postIngredient',
          to: 'postId',
        },
      },
    },
  });
  const prisma = createInMemoryPrisma(tables, {
    methods: {
      $executeRaw: async () => 1,
      // The brand lock finds the brand; the receipt row lock finds nothing.
      $queryRaw: async (_sql: TemplateStringsArray, ...values: unknown[]) =>
        tables
          .table('brand')
          .filter(
            (brand) =>
              brand.id === values[0] && brand.organizationId === values[1],
          )
          .map(({ id }) => ({ id })),
    },
  }) as unknown as PrismaService;
  const logger = createMockLogger();

  const brandAccess = new BrandAccessService(prisma);
  const access = new BrandedGenerationReceiptAccessService(brandAccess);
  const receipts = new BrandedGenerationReceiptsService(
    prisma,
    access,
    new BrandedGenerationPromptStoreService(access),
  );
  const material = new BrandedGenerationArtifactMaterialService(
    prisma,
    access,
    receipts,
  );
  const validator = new BrandValidationService();

  /** The brand revisions on file; `failure` is what reading them answers. */
  const identity = {
    approved: brandSnapshot() as BrandIdentitySnapshotV1,
    drafts: { 'draft-1': brandSnapshot('provisional', 'draft-1') } as Record<
      string,
      BrandIdentitySnapshotV1
    >,
    failure: undefined as Error | undefined,
  };
  const read = (snapshot: BrandIdentitySnapshotV1 | undefined) => {
    if (identity.failure) throw identity.failure;
    if (!snapshot) throw new Error('unknown revision');
    return snapshot;
  };
  const skills = { failure: undefined as Error | undefined };
  /** What the text model was asked, with the key it was asked on. */
  const completions: { apiKey?: string; request: Row }[] = [];
  /** The model's answers in order; it says hello when none is left. */
  const replies: Array<{
    content?: string;
    error?: Error;
    id?: string | null;
  }> = [];
  const provider = { isKeyMissing: false };

  const service = new BrandedTextGenerationService(
    receipts,
    {
      preview: async () => read(identity.approved),
      previewProvisional: async (_actor: unknown, draftId: string) =>
        read(identity.drafts[draftId]),
    } as unknown as BrandIdentitySnapshotService,
    material,
    validator,
    new BrandValidationReceiptService(material, receipts, validator),
    new HarnessGenerationService(
      {
        composeBriefLayers: async () => [],
      } as unknown as ContentHarnessService,
      logger,
      brandAccess,
    ),
    {
      buildSkillPromptSections: () => '',
      resolveActiveSkills: async () => {
        if (skills.failure) throw skills.failure;
        return [];
      },
    } as unknown as SkillRuntimeService,
    {
      assertApiKeyAvailable: () => {
        if (provider.isKeyMissing)
          throw new MissingProviderKeyException(
            'OpenRouter',
            'OPENROUTER_API_KEY',
          );
      },
      chatCompletion: async (request: Row, apiKey?: string) => {
        completions.push({ apiKey, request });
        const reply = replies.shift() ?? {};
        if (reply.error) throw reply.error;
        return {
          choices: [
            { message: { content: reply.content ?? '  Hello world  ' } },
          ],
          id: reply.id === null ? undefined : (reply.id ?? 'gen-1'),
        };
      },
    } as unknown as OpenRouterService,
    brandAccess,
  );

  tables.insert('organization', { id: ORG, isDeleted: false });
  tables.insert('brand', { id: BRAND, isDeleted: false, organizationId: ORG });
  tables.insert('role', {
    id: 'role-owner',
    isDeleted: false,
    key: MemberRole.OWNER,
  });
  const member = tables.insert('member', {
    id: 'member-a',
    isActive: true,
    isDeleted: false,
    organizationId: ORG,
    roleId: 'role-owner',
    userId: USER,
  });

  /** The keys asked for, by model. */
  const keyLookups: string[] = [];
  const posts = () => tables.table('post');
  const request: BrandedTextGenerationRequestV1 = {
    acceptText: (text) => text.length <= 280,
    initiatingActor: { organizationId: ORG, userId: USER },
    input: INPUT,
    persistText: async (text) => {
      const post = tables.insert('post', {
        brandId: BRAND,
        credentialId: null,
        description: text,
        format: null,
        isDeleted: false,
        order: 0,
        organizationId: ORG,
        parentId: null,
        platform: 'twitter',
      });
      return { postId: String(post.id) };
    },
    privateLearning: PRIVATE_LEARNING,
    resolveApiKey: async (model) => {
      keyLookups.push(model);
      return 'byok-key';
    },
  };

  return {
    completions,
    identity,
    keyLookups,
    member,
    posts,
    provider,
    receipts,
    replies,
    request,
    service,
    skills,
    validator,
    /** The stored receipts as their owner reads them. */
    stored: (): BrandedGenerationReceiptV1[] =>
      tables
        .table('brandedGenerationReceipt')
        .map((row) => row.projection as BrandedGenerationReceiptV1),
  };
}

export type BrandedTextWorld = ReturnType<typeof createBrandedTextWorld>;
