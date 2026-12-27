import {
  AgentArtifactReferenceService,
  type AgentArtifactReferenceTransaction,
} from '@api/index';
import { authorizeAgentArtifactWrite } from '@api/shared/utils/agent-artifact-reference-write.util';
import { IngredientStatus } from '@genfeedai/contracts';
import type {
  AgentArtifactRecordKind,
  AgentArtifactReference,
} from '@genfeedai/contracts/interfaces';
import { getBrandLimit } from '@libs/prisma/brand-limit.context';
import {
  ConflictException,
  ForbiddenException,
  HttpStatus,
} from '@nestjs/common';

vi.mock('@genfeedai/serializers', () => {
  const serializer = {
    serialize: vi.fn((record: { id?: string }) => ({
      data: { id: record.id },
    })),
  };
  return {
    ArticleSerializer: serializer,
    AssetSerializer: serializer,
    IngredientSerializer: serializer,
    NewsletterSerializer: serializer,
    PostSerializer: serializer,
  };
});

const orgId = 'org-1';
const brandId = 'brand-1';
const userId = 'user-1';

function reference(
  kind: AgentArtifactRecordKind,
  recordId = `${kind}-1`,
): AgentArtifactReference {
  return {
    brandId,
    kind,
    organizationId: orgId,
    recordId,
    serializer: kind,
  } as AgentArtifactReference;
}

function createPrismaMock() {
  const delegate = () => ({
    create: vi.fn(),
    findFirst: vi.fn(),
    findUnique: vi.fn(),
    updateMany: vi.fn(),
  });
  return {
    agentMessage: delegate(),
    article: delegate(),
    asset: delegate(),
    brand: delegate(),
    contentVersionPin: delegate(),
    ingredient: delegate(),
    member: delegate(),
    newsletter: delegate(),
    organization: delegate(),
    post: delegate(),
  };
}

describe('AgentArtifactReferenceService', () => {
  let prisma: ReturnType<typeof createPrismaMock>;
  let service: AgentArtifactReferenceService;
  let logger: { log: ReturnType<typeof vi.fn> };

  beforeEach(() => {
    prisma = createPrismaMock();
    logger = { log: vi.fn() };
    service = new AgentArtifactReferenceService(
      prisma as never,
      logger as never,
    );
  });

  it.each<{
    fixture: Record<string, unknown>;
    kind: AgentArtifactRecordKind;
  }>([
    {
      fixture: {
        brandId,
        id: 'article-1',
        organizationId: orgId,
        title: 'Article',
      },
      kind: 'article',
    },
    {
      fixture: {
        id: 'asset-1',
        parentBrandId: brandId,
        parentType: 'BRAND',
        sha256: 'asset-sha',
      },
      kind: 'asset',
    },
    {
      fixture: {
        brandId,
        id: 'ingredient-1',
        organizationId: orgId,
        sources: [],
        version: 3,
      },
      kind: 'ingredient',
    },
    {
      fixture: {
        brandId,
        content: 'Newsletter',
        id: 'newsletter-1',
        organizationId: orgId,
      },
      kind: 'newsletter',
    },
    {
      fixture: {
        brandId,
        description: 'Post',
        id: 'post-1',
        ingredients: [],
        organizationId: orgId,
      },
      kind: 'post',
    },
  ])(
    'resolves and serializes an authorized $kind record',
    async ({ fixture, kind }) => {
      prisma[kind].findFirst.mockResolvedValue(fixture);
      if (kind === 'asset') {
        prisma.brand.findFirst.mockResolvedValue({
          id: brandId,
          organizationId: orgId,
        });
      }

      const result = await service.resolveReference(reference(kind), {
        brandId,
        organizationId: orgId,
      });

      expect(result).toMatchObject({
        reference: { kind, recordId: `${kind}-1` },
        serialized: { data: { id: `${kind}-1` } },
        source: 'canonical',
      });
    },
  );

  it.each([brandId, 'brand-2', null])(
    'authorizes post writes against canonical scope (%s), ignoring supplied authority',
    async (canonicalBrandId) => {
      prisma.post.findFirst.mockResolvedValue({
        brandId: canonicalBrandId,
        description: 'Post',
        id: 'post-1',
        ingredients: [],
        organizationId: orgId,
      });
      const write = authorizeAgentArtifactWrite({
        authorizer: service,
        inputs: [
          {
            artifactReferences: [
              {
                ...reference('post'),
                brandId: 'forged-brand',
                organizationId: 'forged-org',
                serializer: 'ingredient',
              },
            ],
          },
        ],
        readContext: { brandId, organizationId: orgId },
      });
      if (canonicalBrandId === brandId) {
        await expect(write).resolves.toEqual({
          artifactReferences: [reference('post')],
          artifactVersionPinIds: [],
        });
      } else {
        await expect(write).rejects.toBeInstanceOf(ForbiddenException);
      }
      expect(prisma.post.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'post-1', organizationId: orgId, isDeleted: false },
        }),
      );
    },
  );

  it.each([brandId, null])(
    'allows canonical posts in an unbound organization conversation (%s)',
    async (canonicalBrandId) => {
      prisma.post.findFirst.mockResolvedValue({
        brandId: canonicalBrandId,
        description: 'Post',
        id: 'post-1',
        ingredients: [],
        organizationId: orgId,
      });
      const postReference: AgentArtifactReference = {
        kind: 'post',
        organizationId: orgId,
        recordId: 'post-1',
        serializer: 'post',
        ...(canonicalBrandId ? { brandId: canonicalBrandId } : {}),
      };
      await expect(
        authorizeAgentArtifactWrite({
          authorizer: service,
          inputs: [{ artifactReferences: [postReference] }],
          readContext: { organizationId: orgId },
        }),
      ).resolves.toMatchObject({ artifactReferences: [postReference] });
    },
  );

  it("loads a post's media in the slide order the user arranged", async () => {
    prisma.post.findFirst.mockResolvedValue({
      brandId,
      children: [],
      id: 'post-1',
      ingredientLinks: [
        { ingredient: { id: 'ingredient-b' } },
        { ingredient: { id: 'ingredient-a' } },
      ],
      organizationId: orgId,
    });

    await service.resolveReference(reference('post'), {
      brandId,
      organizationId: orgId,
    });

    const order = [{ position: 'asc' }, { id: 'asc' }];
    expect(prisma.post.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        include: expect.objectContaining({
          children: expect.objectContaining({
            include: {
              ingredientLinks: expect.objectContaining({ orderBy: order }),
            },
          }),
          ingredientLinks: expect.objectContaining({ orderBy: order }),
        }),
      }),
    );
  });

  it('rejects forged reference scope before returning the canonical record', async () => {
    prisma.post.findFirst.mockResolvedValue({
      brandId,
      id: 'post-1',
      ingredients: [],
      organizationId: orgId,
    });

    await expect(
      service.resolveReference(
        { ...reference('post'), brandId: 'brand-forged' },
        { brandId, organizationId: orgId },
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('rejects an asset whose canonical parent identity is incomplete', async () => {
    prisma.asset.findFirst.mockResolvedValue({
      id: 'asset-1',
      parentType: 'INGREDIENT',
      sha256: 'asset-sha',
    });

    await expect(
      service.resolveReference(reference('asset'), {
        brandId,
        organizationId: orgId,
      }),
    ).rejects.toMatchObject({ status: 404 });
    expect(prisma.ingredient.findFirst).not.toHaveBeenCalled();
  });

  it('creates one immutable pin and reuses it for the same material state', async () => {
    const post = {
      brandId,
      credentialId: 'credential-1',
      description: 'Approved copy',
      id: 'post-1',
      ingredients: [{ id: 'ingredient-1' }],
      organizationId: orgId,
      platform: 'twitter',
      scheduledDate: new Date('2026-07-14T10:00:00.000Z'),
      targetSettings: { replyPolicy: 'mentions' },
    };
    prisma.member.findFirst.mockResolvedValue({ id: 'member-1' });
    prisma.post.findFirst.mockResolvedValue(post);
    prisma.contentVersionPin.findFirst
      .mockResolvedValueOnce(null)
      .mockImplementation(
        async ({ where }: { where: { idempotencyKey: string } }) => ({
          brandId,
          contentDigest: 'sha256:v1:placeholder',
          createdAt: new Date('2026-07-13T20:00:00.000Z'),
          createdByUserId: userId,
          id: 'pin-1',
          idempotencyKey: where.idempotencyKey,
          organizationId: orgId,
          provenance: {},
          recordId: 'post-1',
          recordKind: 'post',
          recordVersion: 'pin:pin-1',
        }),
      );
    prisma.contentVersionPin.create.mockImplementation(
      async ({ data }: { data: Record<string, unknown> }) => ({
        ...data,
        createdAt: new Date('2026-07-13T20:00:00.000Z'),
      }),
    );

    const first = await service.createOrReuseVersionPin({
      createdByUserId: userId,
      reference: reference('post'),
    });
    const second = await service.createOrReuseVersionPin({
      createdByUserId: userId,
      reference: reference('post'),
    });

    expect(first.contentDigest).toMatch(/^sha256:v1:[0-9a-f]{64}$/);
    expect(second.idempotencyKey).toBe(first.idempotencyKey);
    expect(prisma.contentVersionPin.create).toHaveBeenCalledTimes(1);
  });

  it('creates the version pin through a caller-provided transaction', async () => {
    const transaction = createPrismaMock();
    transaction.member.findFirst.mockResolvedValue({ id: 'member-1' });
    transaction.post.findFirst.mockResolvedValue({
      brandId,
      description: 'Approved copy',
      id: 'post-1',
      ingredients: [],
      organizationId: orgId,
    });
    transaction.contentVersionPin.findFirst.mockResolvedValue(null);
    transaction.contentVersionPin.create.mockImplementation(
      async ({ data }: { data: Record<string, unknown> }) => ({
        ...data,
        createdAt: new Date('2026-07-13T20:00:00.000Z'),
      }),
    );

    await service.createOrReuseVersionPin({
      createdByUserId: userId,
      reference: reference('post'),
      transaction: transaction as unknown as AgentArtifactReferenceTransaction,
    });

    expect(transaction.post.findFirst).toHaveBeenCalled();
    expect(transaction.contentVersionPin.create).toHaveBeenCalled();
    expect(prisma.post.findFirst).not.toHaveBeenCalled();
    expect(prisma.contentVersionPin.create).not.toHaveBeenCalled();
  });

  it('fails closed when canonical post material changes after pinning', async () => {
    const original = {
      brandId,
      credentialId: 'credential-1',
      description: 'Approved copy',
      id: 'post-1',
      ingredients: [],
      organizationId: orgId,
      platform: 'twitter',
      targetSettings: {},
    };
    prisma.member.findFirst.mockResolvedValue({ id: 'member-1' });
    prisma.post.findFirst.mockResolvedValue(original);
    prisma.contentVersionPin.findFirst.mockResolvedValueOnce(null);
    prisma.contentVersionPin.create.mockImplementation(
      async ({ data }: { data: Record<string, unknown> }) => ({
        ...data,
        createdAt: new Date('2026-07-13T20:00:00.000Z'),
      }),
    );
    const pin = await service.createOrReuseVersionPin({
      createdByUserId: userId,
      reference: reference('post'),
    });

    prisma.contentVersionPin.findFirst.mockResolvedValue({
      brandId,
      contentDigest: pin.contentDigest,
      createdAt: new Date(pin.createdAt),
      createdByUserId: userId,
      id: pin.id,
      idempotencyKey: pin.idempotencyKey,
      organizationId: orgId,
      provenance: {},
      recordId: 'post-1',
      recordKind: 'post',
      recordVersion: pin.recordVersion,
    });
    prisma.post.findFirst.mockResolvedValue({
      ...original,
      description: 'Mutated after approval',
    });

    await expect(
      service.assertVersionPinCurrent({
        pinId: pin.id,
        readContext: { brandId, organizationId: orgId },
      }),
    ).rejects.toMatchObject({
      response: expect.objectContaining({
        code: 'content_version_pin_mismatch',
      }),
    });
  });

  describe('generated outputs whose render failed', () => {
    let ingredients: Map<string, Record<string, unknown>>;

    function storeIngredient(id: string, status: IngredientStatus) {
      ingredients.set(id, {
        brandId,
        id,
        organizationId: orgId,
        sources: [],
        status,
        version: 1,
      });
    }

    beforeEach(() => {
      ingredients = new Map();
      prisma.ingredient.findFirst.mockImplementation(
        async ({
          where,
        }: {
          where: { id: string; organizationId: string };
        }) => {
          const row = ingredients.get(where.id);
          return row && row.organizationId === where.organizationId
            ? row
            : null;
        },
      );
      prisma.agentMessage.findFirst.mockResolvedValue({
        artifactReferences: [
          reference('ingredient', 'image-1'),
          reference('ingredient', 'video-1'),
        ],
        id: 'message-1',
        isLegacyArtifactReferenceEligible: false,
        legacyArtifactReferenceReadCount: 0,
        metadata: {},
      });
      prisma.agentMessage.updateMany.mockResolvedValue({ count: 1 });
    });

    async function readMessageOutputIds(): Promise<string[]> {
      const resolved = await service.resolveMessageReferences({
        messageId: 'message-1',
        readContext: { brandId, organizationId: orgId },
      });
      return resolved.map((item) => item.reference.recordId);
    }

    it('drops a render recorded while queued once it fails, on every later read', async () => {
      storeIngredient('image-1', IngredientStatus.GENERATED);
      storeIngredient('video-1', IngredientStatus.PROCESSING);
      await expect(readMessageOutputIds()).resolves.toEqual([
        'image-1',
        'video-1',
      ]);

      storeIngredient('video-1', IngredientStatus.FAILED);
      await expect(readMessageOutputIds()).resolves.toEqual(['image-1']);
      await expect(readMessageOutputIds()).resolves.toEqual(['image-1']);
    });

    it('keeps a render that succeeded', async () => {
      storeIngredient('image-1', IngredientStatus.GENERATED);
      storeIngredient('video-1', IngredientStatus.GENERATED);

      await expect(readMessageOutputIds()).resolves.toEqual([
        'image-1',
        'video-1',
      ]);
    });

    it('rejects a failed render as a reusable reference', async () => {
      storeIngredient('video-1', IngredientStatus.FAILED);

      await expect(
        service.resolveReference(reference('ingredient', 'video-1'), {
          brandId,
          organizationId: orgId,
        }),
      ).rejects.toMatchObject({ status: HttpStatus.GONE });
    });

    it('still refuses an output that belongs to another organization', async () => {
      storeIngredient('image-1', IngredientStatus.GENERATED);
      ingredients.set('video-1', {
        ...ingredients.get('image-1'),
        id: 'video-1',
        organizationId: 'org-2',
      });

      await expect(readMessageOutputIds()).rejects.toMatchObject({
        status: HttpStatus.NOT_FOUND,
      });
    });
  });

  it('resolves only allowlisted canonical ids from an eligible legacy message', async () => {
    prisma.agentMessage.findFirst.mockResolvedValue({
      artifactReferences: [],
      id: 'message-1',
      isLegacyArtifactReferenceEligible: true,
      legacyArtifactReferenceReadCount: 0,
      metadata: {
        mediaUrl: 'https://cdn.example/untrusted.mp4',
        uiActions: [
          {
            contentId: 'ingredient-1',
            images: ['https://cdn.example/copied.png'],
            textContent: 'Copied presentation text',
          },
        ],
      },
    });
    prisma.agentMessage.updateMany.mockResolvedValue({ count: 1 });
    prisma.ingredient.findFirst.mockResolvedValue({
      brandId,
      id: 'ingredient-1',
      organizationId: orgId,
      sources: [],
      version: 1,
    });

    const resolved = await service.resolveMessageReferences({
      messageId: 'message-1',
      readContext: { brandId, organizationId: orgId },
      telemetry: { client: 'web', deployment: 'saas' },
    });

    expect(resolved).toHaveLength(1);
    expect(resolved[0].reference).toMatchObject({
      kind: 'ingredient',
      recordId: 'ingredient-1',
    });
    expect(logger.log).toHaveBeenCalledWith(
      'agent_artifact_reference_read',
      expect.objectContaining({
        client: 'web',
        deployment: 'saas',
        organizationId: orgId,
        resolution: 'legacy-message',
      }),
    );
    expect(JSON.stringify(logger.log.mock.calls)).not.toMatch(
      /brandId|messageId|ingredient-1|Copied presentation text/,
    );
  });

  describe('for a reader held to some brands', () => {
    const lostBrandId = 'brand-lost';
    const recordBrands: Record<string, string> = {
      'post-kept': brandId,
      'post-lost': lostBrandId,
    };
    let messageLimits: Array<readonly string[] | undefined>;

    beforeEach(() => {
      messageLimits = [];
      // The database client hides rows outside the limit in force.
      prisma.post.findFirst.mockImplementation(
        async ({ where }: { where: { id: string } }) => {
          const recordBrandId = recordBrands[where.id];
          const limit = getBrandLimit();
          if (!recordBrandId || (limit && !limit.includes(recordBrandId))) {
            return null;
          }
          return {
            brandId: recordBrandId,
            description: `Text of ${where.id}`,
            id: where.id,
            ingredients: [],
            organizationId: orgId,
          };
        },
      );
      prisma.agentMessage.updateMany.mockImplementation(async () => {
        messageLimits.push(getBrandLimit());
        return { count: 1 };
      });
    });

    function storeMessage(message: Record<string, unknown>) {
      prisma.agentMessage.findFirst.mockImplementation(async () => {
        messageLimits.push(getBrandLimit());
        return {
          artifactReferences: [],
          id: 'message-1',
          isLegacyArtifactReferenceEligible: false,
          legacyArtifactReferenceReadCount: 0,
          metadata: {},
          ...message,
        };
      });
    }

    async function readIds(brandIds?: string[]) {
      const resolved = await service.resolveMessageReferences({
        ...(brandIds ? { contentLimit: { brandIds } } : {}),
        messageId: 'message-1',
        readContext: { organizationId: orgId },
      });
      return resolved.map((item) => item.reference.recordId);
    }

    it.each([
      [
        'typed references',
        {
          artifactReferences: [
            reference('post', 'post-kept'),
            { ...reference('post', 'post-lost'), brandId: lostBrandId },
          ],
        },
      ],
      [
        'legacy references',
        {
          isLegacyArtifactReferenceEligible: true,
          metadata: {
            uiActions: [{ contentId: 'post-kept' }, { contentId: 'post-lost' }],
          },
        },
      ],
    ])('leaves out records of a brand they lost: %s', async (kind, message) => {
      if (kind === 'legacy references') {
        // A legacy id is looked up as an ingredient.
        prisma.ingredient.findFirst.mockImplementation(
          prisma.post.findFirst.getMockImplementation(),
        );
      }
      storeMessage(message);

      await expect(readIds()).resolves.toEqual(['post-kept', 'post-lost']);
      await expect(readIds([brandId])).resolves.toEqual(['post-kept']);
      // The message is the reader's own, so it is read without the limit.
      expect(messageLimits.every((limit) => limit === undefined)).toBe(true);
    });

    it('still reports a missing record to a reader who sees every brand', async () => {
      storeMessage({ artifactReferences: [reference('post', 'post-gone')] });

      await expect(readIds()).rejects.toMatchObject({
        status: HttpStatus.NOT_FOUND,
      });
      await expect(readIds([brandId])).resolves.toEqual([]);
    });
  });

  it('stops legacy compatibility after the bounded read limit', async () => {
    prisma.agentMessage.findFirst.mockResolvedValue({
      artifactReferences: [],
      id: 'message-1',
      isLegacyArtifactReferenceEligible: true,
      legacyArtifactReferenceReadCount: 20,
      metadata: {},
    });

    await expect(
      service.resolveMessageReferences({
        messageId: 'message-1',
        readContext: { organizationId: orgId },
      }),
    ).rejects.toBeInstanceOf(ConflictException);
  });
});
