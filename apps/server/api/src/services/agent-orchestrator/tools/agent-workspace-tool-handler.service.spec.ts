import { organizationIssuerLookup } from '@api/authorization/brand-access/actor-api-key.fixture';
import { IngredientCharacterFilterService } from '@api/collections/ingredients/services/ingredient-character-filter.service';
import { BRAND_ACCESS_MISSING_MESSAGE } from '@api/services/agent-orchestrator/tools/agent-brand-access.util';
import type { ToolExecutionContext } from '@api/services/agent-orchestrator/tools/agent-tool-executor.service';
import { AgentWorkspaceToolHandler } from '@api/services/agent-orchestrator/tools/agent-workspace-tool-handler.service';
import { brandAccessFixture } from '@api/shared/testing/brand-access.fixture';
import { requireUiAction } from '@api-test/helpers/agent-ui-action';
import {
  IngredientCategory,
  LibraryAssetSort,
  MemberRole,
} from '@genfeedai/contracts';
import { createLibraryAssetRoute } from '@genfeedai/contracts/constants';
import { ingredientResponseIds } from '@genfeedai/serializers';
import { testId } from '@helpers/testing/test-id.helper';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const brandRuntime = vi.hoisted(() => ({ cloud: false }));
vi.mock('@genfeedai/config', async (original) => ({
  ...(await original<typeof import('@genfeedai/config')>()),
  isCloudDeployment: () => brandRuntime.cloud,
}));
beforeEach(() => {
  brandRuntime.cloud = false;
});

function withBrandAccessFixture(
  handler: AgentWorkspaceToolHandler,
): AgentWorkspaceToolHandler {
  Object.assign(handler, { brandAccessService: brandAccessFixture() });
  return handler;
}

function createHandler(): AgentWorkspaceToolHandler {
  return withBrandAccessFixture(
    new AgentWorkspaceToolHandler(
      {} as ConstructorParameters<typeof AgentWorkspaceToolHandler>[0],
      {} as ConstructorParameters<typeof AgentWorkspaceToolHandler>[1],
      {} as ConstructorParameters<typeof AgentWorkspaceToolHandler>[2],
      {} as ConstructorParameters<typeof AgentWorkspaceToolHandler>[3],
      {} as ConstructorParameters<typeof AgentWorkspaceToolHandler>[4],
      {} as ConstructorParameters<typeof AgentWorkspaceToolHandler>[5],
      {} as ConstructorParameters<typeof AgentWorkspaceToolHandler>[6],
      {} as ConstructorParameters<typeof AgentWorkspaceToolHandler>[7],
    ),
  );
}

describe('AgentWorkspaceToolHandler.openStudioHandoff', () => {
  it('refuses to invent a generate URL when no ingredient is present', async () => {
    const result = await createHandler().openStudioHandoff({ type: 'image' });

    expect(result.success).toBe(false);
    expect(result.error).toContain('prepare_generation');
    expect(JSON.stringify(result)).not.toContain('/studio?type=');
    expect(JSON.stringify(result)).not.toContain('/g/');
  });

  it('opens an existing image in Library, not the retired gallery path', async () => {
    const result = await createHandler().openStudioHandoff({
      ingredientId: 'img-1',
      type: 'image',
    });

    expect(result.success).toBe(true);
    expect(result.data).toEqual(
      expect.objectContaining({
        href: createLibraryAssetRoute(IngredientCategory.IMAGE, 'img-1'),
        ingredientId: 'img-1',
      }),
    );
    expect(
      requireUiAction(result.nextActions, 'studio_handoff_card').studioUrl,
    ).toBe(createLibraryAssetRoute(IngredientCategory.IMAGE, 'img-1'));
    expect(JSON.stringify(result)).not.toContain('/g/');
    expect(JSON.stringify(result)).not.toContain('/studio?type=');
  });
});

describe('AgentWorkspaceToolHandler.requestMediaUpload', () => {
  function fixture() {
    const uploads = {
      getPresignedUploadUrl: vi.fn().mockResolvedValue({
        id: 'asset-1',
        uploadMethod: 'PUT',
        uploadUrl: 'https://upload.example.test',
        publicUrl: 'https://cdn.example.test/asset-1',
        s3Key: 'ingredients/images/asset-1',
        expiresIn: 3600,
      }),
    };
    const brands = {
      findAll: vi.fn().mockResolvedValue({ docs: [{ id: 'brand-1' }] }),
      findOne: vi.fn().mockResolvedValue({ id: 'brand-1' }),
    };
    // #5219: resolveGenerationBrand's per-member fallback. Defaults to the
    // brand the pre-#5219 isSelected fixtures used, so tests that don't care
    // about member resolution keep working unchanged.
    const members = {
      findOne: vi.fn().mockResolvedValue({ currentBrandId: 'brand-1' }),
    };
    const handler = withBrandAccessFixture(
      new AgentWorkspaceToolHandler(
        {} as ConstructorParameters<typeof AgentWorkspaceToolHandler>[0],
        brands as unknown as ConstructorParameters<
          typeof AgentWorkspaceToolHandler
        >[1],
        members as unknown as ConstructorParameters<
          typeof AgentWorkspaceToolHandler
        >[2],
        {} as ConstructorParameters<typeof AgentWorkspaceToolHandler>[3],
        {} as ConstructorParameters<typeof AgentWorkspaceToolHandler>[4],
        uploads as unknown as ConstructorParameters<
          typeof AgentWorkspaceToolHandler
        >[5],
        {} as ConstructorParameters<typeof AgentWorkspaceToolHandler>[6],
        {} as ConstructorParameters<typeof AgentWorkspaceToolHandler>[7],
      ),
    );
    return { brands, handler, members, uploads };
  }
  const params = {
    filename: 'photo.png',
    contentType: 'image/png',
    category: 'image',
  };
  const ctx: ToolExecutionContext = {
    organizationId: 'org-1',
    userId: 'user-1',
    threadId: 'thread-1',
    validatedScope: {
      brandId: 'brand-1',
      organizationId: 'org-1',
      userId: 'user-1',
      threadId: 'thread-1',
      contextVersion: 1,
      isLegacyFallback: false,
      isVersionExplicit: true,
      source: 'explicit',
    },
  };

  it('preserves the validated thread brand when the direct brand is absent', async () => {
    const { handler, uploads } = fixture();
    expect((await handler.requestMediaUpload(params, ctx)).success).toBe(true);
    expect(uploads.getPresignedUploadUrl).toHaveBeenCalledWith(
      expect.objectContaining({ brandId: 'brand-1' }),
      expect.anything(),
    );
  });

  it('reserves the asset under the brand the caller names, not the member current brand (#11076)', async () => {
    const { brands, handler, uploads } = fixture();
    brands.findOne.mockImplementation(async (query: { id?: string }) =>
      query.id ? { id: query.id } : null,
    );
    const result = await handler.requestMediaUpload(
      { ...params, brandId: ' brand-2 ' },
      { organizationId: 'org-1', userId: 'user-1' },
    );
    expect(result.success).toBe(true);
    expect(uploads.getPresignedUploadUrl).toHaveBeenCalledWith(
      expect.objectContaining({ brandId: 'brand-2', organizationId: 'org-1' }),
      expect.anything(),
    );
  });

  it('rejects a named brand outside the organization instead of using the current brand', async () => {
    const { brands, handler, uploads } = fixture();
    brands.findOne.mockResolvedValue(null);
    const result = await handler.requestMediaUpload(
      { ...params, brandId: 'foreign-brand' },
      { organizationId: 'org-1', userId: 'user-1' },
    );
    expect(result.success).toBe(false);
    expect(uploads.getPresignedUploadUrl).not.toHaveBeenCalled();
  });

  it('rejects brandless uploads before reserving an asset', async () => {
    const { brands, handler, uploads } = fixture();
    brands.findOne.mockResolvedValue(null);
    const result = await handler.requestMediaUpload(params, {
      organizationId: 'org-1',
      userId: 'user-1',
    });
    expect(result.success).toBe(false);
    expect(result.error).toContain('brand');
    expect(uploads.getPresignedUploadUrl).not.toHaveBeenCalled();
  });

  it('resolves the selected brand for headless MCP calls', async () => {
    const { brands, handler, members, uploads } = fixture();
    const result = await handler.requestMediaUpload(params, {
      organizationId: 'org-1',
      userId: 'user-1',
    });
    expect(result.success).toBe(true);
    // #5219: no isSelected filter — resolved via the acting member's
    // currentBrandId.
    expect(members.findOne).toHaveBeenCalledWith({
      organizationId: 'org-1',
      userId: 'user-1',
    });
    expect(brands.findOne).toHaveBeenCalledWith({
      id: 'brand-1',
      organizationId: 'org-1',
    });
    expect(uploads.getPresignedUploadUrl).toHaveBeenCalledWith(
      expect.objectContaining({ brandId: 'brand-1', organizationId: 'org-1' }),
      expect.anything(),
    );
  });

  it('asks a headless caller to name the brand when the organization has several', async () => {
    const { brands, handler, uploads } = fixture();
    brands.findAll.mockResolvedValue({
      docs: [
        { id: 'brand-1', label: 'Shayla' },
        { id: 'brand-2', label: 'Koro' },
      ],
    });
    const result = await handler.requestMediaUpload(params, {
      organizationId: 'org-1',
      userId: 'user-1',
    });
    expect(result.success).toBe(false);
    expect(result.error).toContain('Koro (brand-2)');
    expect(uploads.getPresignedUploadUrl).not.toHaveBeenCalled();
  });

  it('rejects an explicit brand outside the organization without falling back', async () => {
    const { brands, handler, members, uploads } = fixture();
    brands.findOne.mockResolvedValue(null);
    // No member fallback available either, so resolution has nowhere left to
    // fall through to once the request-scoped brand comes back empty.
    members.findOne.mockResolvedValueOnce({});
    const result = await handler.requestMediaUpload(params, {
      ...ctx,
      brandId: 'foreign-brand',
    });
    expect(result.success).toBe(false);
    expect(brands.findOne).toHaveBeenCalledExactlyOnceWith({
      id: 'foreign-brand',
      organizationId: 'org-1',
    });
    expect(uploads.getPresignedUploadUrl).not.toHaveBeenCalled();
  });

  it('returns the files service self-hosted POST_JSON instructions', async () => {
    const { handler, uploads } = fixture();
    uploads.getPresignedUploadUrl.mockResolvedValue({
      id: 'asset-1',
      uploadMethod: 'POST_JSON',
      uploadUrl: 'http://files.local/v1/files/upload',
      publicUrl: 'http://files.local/asset-1',
      s3Key: 'ingredients/images/asset-1',
      expiresIn: 3600,
    });
    const result = await handler.requestMediaUpload(params, {
      ...ctx,
      brandId: 'brand-1',
    });
    expect(result.data).toMatchObject({
      method: 'POST_JSON',
      localUpload: {
        key: 'asset-1',
        source: { type: 'base64', contentType: 'image/png' },
        type: 'images',
      },
    });
    expect(result.data).not.toHaveProperty('headers');
  });
});

type HandlerArgs = ConstructorParameters<typeof AgentWorkspaceToolHandler>;

function buildHandler(overrides: {
  brands?: unknown;
  characterFilter?: unknown;
  credits?: unknown;
  ingredients?: unknown;
  members?: unknown;
  organizationLogoService?: unknown;
  organizations?: unknown;
  personas?: unknown;
  transactions?: unknown;
  users?: unknown;
}): AgentWorkspaceToolHandler {
  // Default brand lookups resolve any id inside the organization and members
  // have no current brand, so tests opt into other behavior explicitly.
  const brands = overrides.brands ?? {
    findOne: vi.fn(async (query: { id?: string }) =>
      query.id ? { id: query.id } : null,
    ),
  };
  const members = overrides.members ?? {
    findOne: vi.fn().mockResolvedValue(null),
  };
  return withBrandAccessFixture(
    new AgentWorkspaceToolHandler(
      (overrides.credits ?? {}) as HandlerArgs[0],
      brands as HandlerArgs[1],
      members as HandlerArgs[2],
      {} as HandlerArgs[3],
      (overrides.personas ?? {}) as HandlerArgs[4],
      {} as HandlerArgs[5],
      (overrides.transactions ?? {}) as HandlerArgs[6],
      (overrides.ingredients ?? {}) as HandlerArgs[7],
      overrides.characterFilter as HandlerArgs[8],
      overrides.users as HandlerArgs[9],
      overrides.organizations as HandlerArgs[10],
      overrides.organizationLogoService as HandlerArgs[11],
    ),
  );
}

const baseCtx = {
  brandId: 'brand-b',
  organizationId: 'org-1',
  userId: 'user-1',
} as ToolExecutionContext;

describe('AgentWorkspaceToolHandler.listAssets characters (#6009)', () => {
  it('lists characters for the active brand through the shared availability rule', async () => {
    const personas = {
      listCharacterMentions: vi.fn().mockResolvedValue([
        {
          handle: 'anna',
          hasReferenceImage: true,
          id: 'persona-1',
          label: 'Anna (shared from another brand)',
        },
      ]),
    };
    const handler = buildHandler({ personas });

    const result = await handler.listAssets(
      { q: 'an', type: 'character' },
      baseCtx,
    );

    expect(personas.listCharacterMentions).toHaveBeenCalledWith({
      brandId: 'brand-b',
      organizationId: 'org-1',
      q: 'an',
    });
    expect(result.data).toEqual({
      characters: [
        expect.objectContaining({
          handle: 'anna',
          hasReferenceImage: true,
        }),
      ],
    });
  });

  it('returns the ordered picture ids of own characters and none for a granted one', async () => {
    const handler = buildHandler({
      personas: {
        listCharacterMentions: vi.fn().mockResolvedValue([
          {
            handle: 'anna',
            hasReferenceImage: true,
            id: 'persona-1',
            label: 'Anna',
            referenceIngredientIds: ['img-2', 'img-1'],
          },
          {
            grantedByOrganizationName: 'Partner',
            handle: 'bo',
            hasReferenceImage: true,
            id: 'persona-2',
            isGranted: true,
            label: 'Bo',
            referenceIngredientIds: ['partner-img'],
          },
        ]),
      },
    });

    const result = await handler.listAssets({ type: 'character' }, baseCtx);

    expect(result.data).toMatchObject({
      characters: [
        { id: 'persona-1', pictureAssetIds: ['img-2', 'img-1'] },
        {
          grantedByOrganizationName: 'Partner',
          id: 'persona-2',
          isGranted: true,
        },
      ],
    });
    expect(JSON.stringify(result.data)).not.toContain('partner-img');
  });

  it('rejects pagination and origin for characters', async () => {
    const result = await buildHandler({}).listAssets(
      { origin: 'UPLOADED', type: 'character' },
      baseCtx,
    );
    expect(result.success).toBe(false);
    expect(result.error).toContain('origin');
  });
});

describe('AgentWorkspaceToolHandler dependency injection (#6040)', () => {
  it('declares the character filter as an injectable class dependency', () => {
    const paramTypes = Reflect.getMetadata(
      'design:paramtypes',
      AgentWorkspaceToolHandler,
    ) as unknown[];

    expect(paramTypes).toContain(IngredientCharacterFilterService);
  });
});

describe('AgentWorkspaceToolHandler.listAssets characterIds (#6039 MCP, #6040)', () => {
  const personaId = testId('persona');
  const fragment = { personaId: { in: [personaId] } };

  it('forwards the character filter built by the Library filter service', async () => {
    const ingredients = { listLibraryAssets: vi.fn().mockResolvedValue([]) };
    const characterFilter = {
      buildFilter: vi.fn().mockResolvedValue(fragment),
    };

    const result = await buildHandler({
      characterFilter,
      ingredients,
    }).listAssets({ characterIds: [personaId], type: 'image' }, baseCtx);

    expect(result.success).toBe(true);
    expect(characterFilter.buildFilter).toHaveBeenCalledWith({
      brandId: 'brand-b',
      characterIds: [personaId],
      organizationId: 'org-1',
    });
    expect(ingredients.listLibraryAssets).toHaveBeenCalledWith(
      expect.objectContaining({ characterFilter: fragment }),
    );
  });

  it('matches nothing when the filter service is unavailable', async () => {
    const ingredients = { listLibraryAssets: vi.fn().mockResolvedValue([]) };

    await buildHandler({ ingredients }).listAssets(
      { characterIds: [personaId], type: 'video' },
      baseCtx,
    );

    const { characterFilter } =
      ingredients.listLibraryAssets.mock.calls[0]?.[0] ?? {};
    expect(JSON.stringify(characterFilter)).not.toContain(personaId);
    expect(characterFilter).not.toEqual({});
  });

  it('rejects more than 25 ids, non-ids, and use with type character', async () => {
    const handler = buildHandler({ ingredients: {} });
    for (const characterIds of [
      Array.from({ length: 26 }, () => personaId),
      ['not an id'],
      'ckabc',
    ]) {
      const result = await handler.listAssets(
        { characterIds, type: 'image' },
        baseCtx,
      );
      expect(result.success).toBe(false);
      expect(result.error).toContain('characterIds');
    }
    const misuse = await handler.listAssets(
      { characterIds: [personaId], type: 'character' },
      baseCtx,
    );
    expect(misuse.success).toBe(false);
    expect(misuse.error).toContain('characterIds');
  });
});

describe('AgentWorkspaceToolHandler.listAssets tags (#6011)', () => {
  const [first, second] = [testId('tag', 1), testId('tag', 2)];

  function build() {
    const ingredients = { listLibraryAssets: vi.fn().mockResolvedValue([]) };
    return { handler: buildHandler({ ingredients }), ingredients };
  }

  it('filters by any of the tags by default', async () => {
    const { handler, ingredients } = build();

    await handler.listAssets({ tags: [first, second], type: 'image' }, baseCtx);

    expect(ingredients.listLibraryAssets).toHaveBeenCalledWith(
      expect.objectContaining({
        tagFilter: {
          tags: { some: { id: { in: [first, second] }, isDeleted: false } },
        },
      }),
    );
  });

  it('requires every tag in all mode', async () => {
    const { handler, ingredients } = build();

    await handler.listAssets(
      { tagMatch: 'all', tags: [first, second], type: 'video' },
      baseCtx,
    );

    expect(ingredients.listLibraryAssets).toHaveBeenCalledWith(
      expect.objectContaining({
        tagFilter: {
          AND: [
            { tags: { some: { id: first, isDeleted: false } } },
            { tags: { some: { id: second, isDeleted: false } } },
          ],
        },
      }),
    );
  });

  it('adds no tag filter when none was asked for', async () => {
    const { handler, ingredients } = build();

    await handler.listAssets({ type: 'image' }, baseCtx);

    expect(ingredients.listLibraryAssets.mock.calls[0][0]).not.toHaveProperty(
      'tagFilter',
    );
  });

  it('rejects malformed, oversized and non-array tag input', async () => {
    const { handler, ingredients } = build();

    for (const tags of [
      ['not an id!'],
      [first, 7],
      first,
      Array.from({ length: 26 }, (_, index) => testId('tag', index + 1)),
    ]) {
      const result = await handler.listAssets({ tags, type: 'image' }, baseCtx);
      expect(result.success).toBe(false);
      expect(result.error).toContain('tags must be at most 25 tag ids');
    }
    expect(ingredients.listLibraryAssets).not.toHaveBeenCalled();
  });

  it('rejects an unknown tagMatch', async () => {
    const { handler, ingredients } = build();

    const result = await handler.listAssets(
      { tagMatch: 'both', tags: [first], type: 'image' },
      baseCtx,
    );

    expect(result).toMatchObject({
      error: 'tagMatch must be any or all.',
      success: false,
    });
    expect(ingredients.listLibraryAssets).not.toHaveBeenCalled();
  });

  it('rejects tags for characters', async () => {
    const result = await buildHandler({}).listAssets(
      { tags: [first], type: 'character' },
      baseCtx,
    );

    expect(result.success).toBe(false);
    expect(result.error).toContain('tags');
  });

  it('returns each asset’s tags so an agent can filter by them', async () => {
    const ingredients = {
      listLibraryAssets: vi.fn().mockResolvedValue([
        {
          category: 'IMAGE',
          id: 'img-1',
          status: 'GENERATED',
          tags: [
            { backgroundColor: '#000', id: first, label: 'S1E12' },
            { id: second },
            null,
          ],
        },
      ]),
    };

    const result = await buildHandler({ ingredients }).listAssets(
      { type: 'image' },
      baseCtx,
    );

    expect(
      (result.data as { assets: Array<{ tags: unknown }> }).assets[0]?.tags,
    ).toEqual([{ id: first, label: 'S1E12' }]);
  });
});

describe('AgentWorkspaceToolHandler.listAssets uploaded media (#9975)', () => {
  it('lists an upload that has no URL of its own so the media projection signs it', async () => {
    // A cloud deployment computes no `cdnUrl`, and an upload carries no
    // external link, so its URL is null. It must still be recognisable.
    const upload = {
      category: 'IMAGE',
      id: 'upload-1',
      origin: 'UPLOADED',
      s3Key: 'ingredients/images/6f1c2d3e-0000-4000-8000-000000000000',
      status: 'UPLOADED',
    };
    const ingredients = {
      listLibraryAssets: vi.fn().mockResolvedValue([upload]),
    };

    const result = await buildHandler({ ingredients }).listAssets(
      { type: 'image' },
      baseCtx,
    );

    expect(ingredientResponseIds(result.data)).toEqual(['upload-1']);
    expect(JSON.stringify(result.data)).not.toContain('6f1c2d3e');
  });
});

describe('AgentWorkspaceToolHandler.listAssets library assets', () => {
  const row = {
    category: 'IMAGE',
    createdAt: new Date('2026-09-01T00:00:00.000Z'),
    generationPrompt: 'a red fox',
    id: 'img-1',
    origin: 'GENERATED',
    status: 'GENERATED',
    cdnUrl: 'https://cdn.example.test/img-1.png',
  };

  it('scopes the listing to the caller organization and brand with defaults', async () => {
    const ingredients = {
      listLibraryAssets: vi.fn().mockResolvedValue([row]),
    };
    const result = await buildHandler({ ingredients }).listAssets(
      { type: 'image' },
      baseCtx,
    );

    expect(ingredients.listLibraryAssets).toHaveBeenCalledWith({
      brandId: 'brand-b',
      category: IngredientCategory.IMAGE,
      limit: 10,
      offset: 0,
      organizationId: 'org-1',
      origin: undefined,
      viewerId: baseCtx.userId,
    });
    expect(result.data).toEqual({
      assets: [
        {
          category: 'IMAGE',
          cdnUrl: 'https://cdn.example.test/img-1.png',
          createdAt: row.createdAt,
          description: null,
          folderId: null,
          id: 'img-1',
          label: null,
          origin: 'GENERATED',
          prompt: 'a red fox',
          status: 'GENERATED',
          tags: [],
          url: 'https://cdn.example.test/img-1.png',
        },
      ],
      count: 1,
      type: 'image',
    });
  });

  it('lists what a failed generation stored: its structured prompt and reason', async () => {
    const structuredPrompt = {
      assetType: 'video',
      camera: 'handheld phone',
      subject: 'a creator at her desk',
    };
    const failed = {
      ...row,
      category: 'VIDEO',
      generationError: 'The provider timed out',
      generationHarness: {
        enhancedPrompt: 'a long enhanced prompt',
        originalPrompt: 'a red fox',
        structuredPrompt,
      },
      generationProgress: 40,
      generationStage: 'rendering',
      id: 'vid-1',
      status: 'FAILED',
    };
    const ingredients = {
      listLibraryAssets: vi.fn().mockResolvedValue([failed, row]),
    };

    const result = await buildHandler({ ingredients }).listAssets(
      { type: 'video' },
      baseCtx,
    );

    const [listed, plain] = (
      result.data as { assets: Array<Record<string, unknown>> }
    ).assets;
    expect(listed).toMatchObject({
      generationError: 'The provider timed out',
      generationHarness: { structuredPrompt },
      generationProgress: 40,
      generationStage: 'rendering',
    });
    expect(JSON.stringify(listed)).not.toContain('a long enhanced prompt');
    expect(plain).not.toHaveProperty('generationHarness');
    expect(plain).not.toHaveProperty('generationError');
  });

  it('clamps limit, passes offset and origin, and maps each type to its category', async () => {
    const ingredients = { listLibraryAssets: vi.fn().mockResolvedValue([]) };
    const handler = buildHandler({ ingredients });

    await handler.listAssets(
      { limit: 500, offset: 20, origin: 'UPLOADED', type: 'video' },
      baseCtx,
    );
    expect(ingredients.listLibraryAssets).toHaveBeenLastCalledWith(
      expect.objectContaining({
        category: IngredientCategory.VIDEO,
        limit: 50,
        offset: 20,
        origin: 'UPLOADED',
      }),
    );

    await handler.listAssets({ type: 'music' }, baseCtx);
    expect(ingredients.listLibraryAssets).toHaveBeenLastCalledWith(
      expect.objectContaining({ category: IngredientCategory.MUSIC }),
    );
    await handler.listAssets({ type: 'avatar' }, baseCtx);
    expect(ingredients.listLibraryAssets).toHaveBeenLastCalledWith(
      expect.objectContaining({ category: IngredientCategory.AVATAR }),
    );
  });

  it('lists across the organization when the caller has no brand scope', async () => {
    const ingredients = { listLibraryAssets: vi.fn().mockResolvedValue([]) };
    await buildHandler({ ingredients }).listAssets({ type: 'image' }, {
      organizationId: 'org-1',
      userId: 'user-1',
    } as ToolExecutionContext);

    expect(ingredients.listLibraryAssets.mock.calls[0][0]).not.toHaveProperty(
      'brandId',
    );
  });

  it("defaults a headless call to the member's current brand", async () => {
    const ingredients = { listLibraryAssets: vi.fn().mockResolvedValue([]) };
    const members = {
      findOne: vi.fn().mockResolvedValue({ currentBrandId: 'brand-current' }),
    };
    await buildHandler({ ingredients, members }).listAssets({ type: 'video' }, {
      organizationId: 'org-1',
      userId: 'user-1',
    } as ToolExecutionContext);

    expect(ingredients.listLibraryAssets).toHaveBeenCalledWith(
      expect.objectContaining({ brandId: 'brand-current' }),
    );
  });

  it('honors an explicit brand and rejects one outside the organization', async () => {
    const ingredients = { listLibraryAssets: vi.fn().mockResolvedValue([]) };
    const brands = {
      findOne: vi.fn(async (query: { id?: string }) =>
        query.id === 'brand-ok' ? { id: 'brand-ok' } : null,
      ),
    };
    const handler = buildHandler({ brands, ingredients });
    const headless = {
      organizationId: 'org-1',
      userId: 'user-1',
    } as ToolExecutionContext;

    await handler.listAssets({ brandId: 'brand-ok', type: 'image' }, headless);
    expect(ingredients.listLibraryAssets).toHaveBeenCalledWith(
      expect.objectContaining({ brandId: 'brand-ok' }),
    );

    const rejected = await handler.listAssets(
      { brandId: 'brand-elsewhere', type: 'image' },
      headless,
    );
    expect(rejected).toMatchObject({
      error: 'Brand was not found in this organization.',
      success: false,
    });
    expect(ingredients.listLibraryAssets).toHaveBeenCalledTimes(1);
  });

  it('rejects an unknown type, a bad origin and a bad sort', async () => {
    const ingredients = { listLibraryAssets: vi.fn() };
    const handler = buildHandler({ ingredients });

    expect((await handler.listAssets({ type: 'gif' }, baseCtx)).success).toBe(
      false,
    );
    expect(
      (await handler.listAssets({ origin: 'nope', type: 'image' }, baseCtx))
        .error,
    ).toContain('origin must be');
    expect(
      (await handler.listAssets({ sort: 'size', type: 'image' }, baseCtx))
        .error,
    ).toContain('sort must be');
    expect(ingredients.listLibraryAssets).not.toHaveBeenCalled();
  });

  it('searches names, filters by folder and sorts for every asset type', async () => {
    const ingredients = { listLibraryAssets: vi.fn().mockResolvedValue([]) };
    const handler = buildHandler({ ingredients });

    await handler.listAssets(
      { folderId: 'folder-1', q: ' Fox ', sort: 'name', type: 'video' },
      baseCtx,
    );
    expect(ingredients.listLibraryAssets).toHaveBeenLastCalledWith(
      expect.objectContaining({
        folderId: 'folder-1',
        labelQuery: 'Fox',
        sort: LibraryAssetSort.NAME,
      }),
    );

    await handler.listAssets({ folderId: null, type: 'image' }, baseCtx);
    expect(ingredients.listLibraryAssets).toHaveBeenLastCalledWith(
      expect.objectContaining({ folderId: null }),
    );
  });

  it('refuses Library filters on type character', async () => {
    const ingredients = { listLibraryAssets: vi.fn() };
    const result = await buildHandler({ ingredients }).listAssets(
      { folderId: 'folder-1', type: 'character' },
      baseCtx,
    );

    expect(result.success).toBe(false);
    expect(result.error).toContain('folderId');
    expect(ingredients.listLibraryAssets).not.toHaveBeenCalled();
  });
});

describe('AgentWorkspaceToolHandler.getAccount', () => {
  const metrics = {
    breakdown: [{ amount: 12, count: 3, source: 'image' }],
    currentBalance: 88,
    dailySeries: [{ amount: 1, date: '2026-09-01' }],
    monthlySeries: [],
    trendPercentage: 5,
    usage30Days: 40,
    usage7Days: 12,
    weeklySeries: [],
  };

  function accountHandler() {
    const credits = {
      getOrganizationCreditsBalance: vi.fn().mockResolvedValue(88),
      isNeverPaid: vi.fn().mockResolvedValue(false),
    };
    const transactions = {
      getBalanceMetrics: vi.fn().mockResolvedValue({ currentBalance: 88 }),
      getUsageMetrics: vi.fn().mockResolvedValue(metrics),
    };
    const members = {
      findOne: vi.fn().mockResolvedValue({ role: { key: 'admin' } }),
    };
    return {
      credits,
      handler: buildHandler({ credits, members, transactions }),
      members,
      transactions,
    };
  }

  it('returns profile, credits and usage by default without the series', async () => {
    const { handler } = accountHandler();
    const result = await handler.getAccount({}, baseCtx);

    expect(result.data).toEqual({
      credits: { balance: 88 },
      profile: {
        brandId: 'brand-b',
        organizationId: 'org-1',
        role: 'admin',
        userId: 'user-1',
      },
      usage: {
        breakdown: [{ amount: 12, count: 3, source: 'image' }],
        currentBalance: 88,
        trendPercentage: 5,
        usage30Days: 40,
        usage7Days: 12,
      },
    });
  });

  it('tells an agent the organization never paid, so it can offer the $5 start', async () => {
    const { credits, handler } = accountHandler();
    credits.isNeverPaid.mockResolvedValue(true);

    const result = await handler.getAccount({ include: ['profile'] }, baseCtx);

    expect(result.data).toEqual({
      profile: expect.objectContaining({ needsFirstPayment: true }),
    });
  });

  it('says nothing about payment for an organization that paid', async () => {
    const { handler } = accountHandler();

    const result = await handler.getAccount({ include: ['profile'] }, baseCtx);

    expect(
      (result.data as { profile: Record<string, unknown> }).profile,
    ).not.toHaveProperty('needsFirstPayment');
  });

  it('passes non-zero usage through instead of zeroing it', async () => {
    const { handler } = accountHandler();
    const result = await handler.getAccount({ include: ['usage'] }, baseCtx);
    const usage = (result.data as { usage: Record<string, number> }).usage;

    expect(usage.usage7Days).toBe(12);
    expect(usage.usage30Days).toBe(40);
  });

  it('gives a brand-limited API key the balance and no usage figures', async () => {
    const { handler, transactions } = accountHandler();
    const result = await handler.getAccount({ include: ['usage'] }, {
      ...baseCtx,
      apiKeyContext: { allowedBrandIds: ['brand-b'], isApiKey: true },
    } as ToolExecutionContext);

    expect(result.data).toEqual({ usage: { currentBalance: 88 } });
    expect(transactions.getUsageMetrics).not.toHaveBeenCalled();
  });

  it('reads only the requested sections', async () => {
    const { credits, handler, members, transactions } = accountHandler();
    const result = await handler.getAccount({ include: ['credits'] }, baseCtx);

    expect(result.data).toEqual({ credits: { balance: 88 } });
    expect(credits.getOrganizationCreditsBalance).toHaveBeenCalledWith('org-1');
    expect(transactions.getUsageMetrics).not.toHaveBeenCalled();
    expect(members.findOne).not.toHaveBeenCalled();
  });

  it('caps an API key at user unless it carries the admin scope', async () => {
    const { handler } = accountHandler();
    const apiKeyCtx = {
      ...baseCtx,
      apiKeyContext: { isApiKey: true, scopes: [] },
    } as ToolExecutionContext;
    const capped = await handler.getAccount(
      { include: ['profile'] },
      apiKeyCtx,
    );
    expect((capped.data as { profile: { role: string } }).profile.role).toBe(
      'user',
    );

    const session = await handler.getAccount({ include: ['profile'] }, baseCtx);
    expect((session.data as { profile: { role: string } }).profile.role).toBe(
      'admin',
    );
  });

  it('reports whether the caller finished onboarding (#6268)', async () => {
    const users = {
      findOne: vi.fn().mockResolvedValue({ isOnboardingCompleted: false }),
    };
    const handler = buildHandler({ users });
    const result = await handler.getAccount({ include: ['profile'] }, baseCtx);

    expect(users.findOne).toHaveBeenCalledWith({ id: 'user-1' });
    expect(
      (result.data as { profile: { isOnboardingCompleted: boolean } }).profile
        .isOnboardingCompleted,
    ).toBe(false);

    users.findOne.mockResolvedValueOnce({ isOnboardingCompleted: true });
    const done = await handler.getAccount({ include: ['profile'] }, baseCtx);
    expect(
      (done.data as { profile: { isOnboardingCompleted: boolean } }).profile
        .isOnboardingCompleted,
    ).toBe(true);
  });

  it('omits the onboarding flag when the user lookup fails', async () => {
    const users = { findOne: vi.fn().mockRejectedValue(new Error('down')) };
    const handler = buildHandler({ users });
    const result = await handler.getAccount({ include: ['profile'] }, baseCtx);

    expect(result.data).toEqual({
      profile: {
        brandId: 'brand-b',
        organizationId: 'org-1',
        role: '',
        userId: 'user-1',
      },
    });
  });

  it('names the organization and brands next to their ids (#7138)', async () => {
    const organizations = {
      findOne: vi
        .fn()
        .mockResolvedValue({ label: 'Acme Studio', slug: 'acme-studio' }),
    };
    const brands = {
      findAll: vi.fn().mockResolvedValue({
        docs: [
          { id: 'brand-a', label: 'Acme', name: 'Acme', slug: 'acme' },
          { id: 'brand-b', label: 'Beta Co', name: 'Beta', slug: 'beta' },
        ],
      }),
    };
    const handler = buildHandler({ brands, organizations });
    const result = await handler.getAccount({ include: ['profile'] }, baseCtx);

    expect(organizations.findOne).toHaveBeenCalledWith({
      id: 'org-1',
      isDeleted: false,
    });
    expect(result.data).toEqual({
      profile: {
        brandCount: 2,
        brandId: 'brand-b',
        brandName: 'Beta',
        brands: [
          { id: 'brand-a', name: 'Acme' },
          { id: 'brand-b', name: 'Beta' },
        ],
        organizationId: 'org-1',
        organizationName: 'Acme Studio',
        organizationSlug: 'acme-studio',
        role: '',
        userId: 'user-1',
      },
    });
  });

  it('adds each brand logo to the account profile only when includeLogo is set', async () => {
    const logo = {
      category: 'LOGO',
      cdnUrl: 'https://cdn.example/acme.png',
      id: 'l1',
    };
    const brandDocs = [
      { id: 'brand-a', label: 'Acme', name: 'Acme', slug: 'acme' },
      { id: 'brand-b', label: 'Beta', name: 'Beta', slug: 'beta' },
    ];
    const handler = buildHandler({
      brands: {
        attachBrandKitAssetRelations: vi
          .fn()
          .mockResolvedValue([{ ...brandDocs[0], logo }, brandDocs[1]]),
        findAll: vi.fn().mockResolvedValue({ docs: brandDocs }),
      },
    });

    const plain = await handler.getAccount({ include: ['profile'] }, baseCtx);
    const withLogos = await handler.getAccount(
      { include: ['profile'], includeLogo: true },
      baseCtx,
    );

    expect(
      (plain.data as { profile: { brands: unknown[] } }).profile.brands,
    ).toEqual([
      { id: 'brand-a', name: 'Acme' },
      { id: 'brand-b', name: 'Beta' },
    ]);
    expect(
      (withLogos.data as { profile: { brands: unknown[] } }).profile.brands,
    ).toEqual([
      { id: 'brand-a', logo, name: 'Acme' },
      { id: 'brand-b', name: 'Beta' },
    ]);
  });

  it("gives the account the organization's own logo, else its first brand's", async () => {
    const logo = {
      category: 'LOGO',
      cdnUrl: 'https://cdn.example/acme.png',
      id: 'l1',
    };
    const brandDocs = [
      { id: 'brand-a', label: 'Acme', name: 'Acme', slug: 'acme' },
    ];
    const brands = {
      attachBrandKitAssetRelations: vi
        .fn()
        .mockResolvedValue([{ ...brandDocs[0], logo }]),
      findAll: vi.fn().mockResolvedValue({ docs: brandDocs }),
    };
    const own = buildHandler({
      brands,
      organizationLogoService: {
        resolveLogoUrls: vi
          .fn()
          .mockResolvedValue(
            new Map([['org-1', 'https://cdn.example/org.png']]),
          ),
      },
    });
    const none = buildHandler({
      brands,
      organizationLogoService: {
        resolveLogoUrls: vi.fn().mockResolvedValue(new Map()),
      },
    });
    const params = { include: ['profile'], includeLogo: true };

    const withOwnLogo = await own.getAccount(params, baseCtx);
    const withBrandLogo = await none.getAccount(params, baseCtx);
    const plain = await own.getAccount({ include: ['profile'] }, baseCtx);

    expect(
      (withOwnLogo.data as { profile: Record<string, unknown> }).profile
        .organizationLogoUrl,
    ).toBe('https://cdn.example/org.png');
    expect(
      (withBrandLogo.data as { profile: Record<string, unknown> }).profile
        .organizationLogoUrl,
    ).toBe('https://cdn.example/acme.png');
    expect(
      (plain.data as { profile: Record<string, unknown> }).profile,
    ).not.toHaveProperty('organizationLogoUrl');
  });

  it('reports a zero-brand account instead of omitting the brands (#7176)', async () => {
    const brands = { findAll: vi.fn().mockResolvedValue({ docs: [] }) };
    const handler = buildHandler({ brands });
    const result = await handler.getAccount({ include: ['profile'] }, baseCtx);

    expect(
      (result.data as { profile: Record<string, unknown> }).profile,
    ).toMatchObject({ brandCount: 0, brands: [] });
  });

  it('omits identity names when their lookups fail', async () => {
    const organizations = {
      findOne: vi.fn().mockRejectedValue(new Error('down')),
    };
    const brands = { findAll: vi.fn().mockRejectedValue(new Error('down')) };
    const handler = buildHandler({ brands, organizations });
    const result = await handler.getAccount({ include: ['profile'] }, baseCtx);
    const profile = (result.data as { profile: Record<string, unknown> })
      .profile;

    expect(profile).not.toHaveProperty('organizationName');
    expect(profile).not.toHaveProperty('brandCount');
    expect(profile).not.toHaveProperty('brandName');
  });

  it('fails closed to an empty role and rejects unknown sections', async () => {
    const members = { findOne: vi.fn().mockRejectedValue(new Error('down')) };
    const handler = buildHandler({ members });
    const result = await handler.getAccount({ include: ['profile'] }, {
      organizationId: 'org-1',
      userId: 'user-1',
    } as ToolExecutionContext);

    expect(result.data).toEqual({
      profile: { organizationId: 'org-1', role: '', userId: 'user-1' },
    });
    expect(
      (await handler.getAccount({ include: ['secrets'] }, baseCtx)).success,
    ).toBe(false);
  });
});

describe('AgentWorkspaceToolHandler.getBrands', () => {
  const docs = [
    { id: 'b1', label: 'Acme', name: 'Acme', slug: 'acme' },
    { id: 'b2', label: 'Beta Co', name: 'Beta', slug: 'beta' },
  ];
  const brands = { findAll: vi.fn().mockResolvedValue({ docs }) };
  const handler = buildHandler({ brands });

  it('lists the organization brands without brandId', async () => {
    const result = await handler.getBrands({}, baseCtx);

    expect(brands.findAll).toHaveBeenCalledWith(
      { where: { isDeleted: false, organizationId: 'org-1' } },
      {},
    );
    expect(
      (result.data as { brands: unknown[] }).brands.map(
        (brand) => (brand as { id: string }).id,
      ),
    ).toEqual(['b1', 'b2']);
  });

  it('attaches logos only when includeLogo is set', async () => {
    const attach = vi.fn().mockResolvedValue([
      {
        ...docs[0],
        logo: {
          category: 'LOGO',
          cdnUrl: 'https://cdn.example/a.png',
          id: 'l1',
        },
      },
    ]);
    const withLogos = buildHandler({
      brands: {
        attachBrandKitAssetRelations: attach,
        findAll: vi.fn().mockResolvedValue({ docs: [docs[0]] }),
      },
    });

    const plain = await withLogos.getBrands({}, baseCtx);
    expect(attach).not.toHaveBeenCalled();
    expect(
      (plain.data as { brands: Record<string, unknown>[] }).brands[0],
    ).not.toHaveProperty('logo');

    const result = await withLogos.getBrands({ includeLogo: true }, baseCtx);
    expect(attach).toHaveBeenCalledWith([docs[0]], 'org-1');
    expect(
      (result.data as { brands: { logo: { cdnUrl: string } }[] }).brands[0].logo
        .cdnUrl,
    ).toBe('https://cdn.example/a.png');
  });

  it.each(['b2', 'BETA', 'beta co'])(
    'returns the one brand matched by %s',
    async (brandId) => {
      const result = await handler.getBrands({ brand: brandId }, baseCtx);
      expect(result.success).toBe(true);
      expect((result.data as { brand: { id: string } }).brand.id).toBe('b2');
    },
  );

  it('fails when the brand is not in the organization', async () => {
    const result = await handler.getBrands({ brand: 'ghost' }, baseCtx);
    expect(result).toMatchObject({
      error: 'Brand was not found in this organization.',
      success: false,
    });
  });
});

describe('get_assets Library shelves', () => {
  it('passes the Unsorted shelf within the authorized brand and organization', async () => {
    const ingredients = { listLibraryAssets: vi.fn().mockResolvedValue([]) };
    const result = await buildHandler({ ingredients }).listAssets(
      { type: 'image', shelf: 'unsorted' },
      baseCtx,
    );
    expect(result.success).toBe(true);
    expect(ingredients.listLibraryAssets).toHaveBeenCalledWith(
      expect.objectContaining({
        shelf: 'unsorted',
        organizationId: baseCtx.organizationId,
      }),
    );
  });
  it('refuses invalid shelves rather than reviewing the whole library', async () => {
    const ingredients = { listLibraryAssets: vi.fn() };
    const result = await buildHandler({ ingredients }).listAssets(
      { type: 'image', shelf: 'not-a-shelf' },
      baseCtx,
    );
    expect(result.success).toBe(false);
    expect(ingredients.listLibraryAssets).not.toHaveBeenCalled();
  });
});

describe('AgentWorkspaceToolHandler live Cloud brand discovery', () => {
  function fixture() {
    brandRuntime.cloud = true;
    const membership = {
      role: { key: MemberRole.USER },
      roleKey: MemberRole.OWNER,
      brands: [{ id: 'brand-a' }],
    };
    const findMember = vi.fn().mockImplementation(async () => membership);
    const count = vi.fn().mockResolvedValue(2);
    const findAll = vi.fn().mockImplementation(async ({ where }) => {
      expect(findMember).toHaveBeenCalled();
      const ids = where.id?.in ?? ['brand-a', 'brand-b'];
      return {
        docs: ids.map((id: string) => ({ id, name: id, label: id, slug: id })),
      };
    });
    const handler = new AgentWorkspaceToolHandler(
      {} as ConstructorParameters<typeof AgentWorkspaceToolHandler>[0],
      { count, findAll } as unknown as ConstructorParameters<
        typeof AgentWorkspaceToolHandler
      >[1],
      {} as ConstructorParameters<typeof AgentWorkspaceToolHandler>[2],
      {} as ConstructorParameters<typeof AgentWorkspaceToolHandler>[3],
      {} as ConstructorParameters<typeof AgentWorkspaceToolHandler>[4],
      {} as ConstructorParameters<typeof AgentWorkspaceToolHandler>[5],
      {} as ConstructorParameters<typeof AgentWorkspaceToolHandler>[6],
      {} as ConstructorParameters<typeof AgentWorkspaceToolHandler>[7],
    );
    Object.assign(handler, {
      brandAccessService: brandAccessFixture(
        asPrismaService({
          organization: {
            findFirst: organizationIssuerLookup(
              vi.fn().mockResolvedValue({ scopes: [] }),
              'org-a',
            ),
          },
          member: { findFirst: findMember },
        }),
      ),
    });
    return { count, handler, membership, findMember, findAll };
  }
  const actor: ToolExecutionContext = {
    userId: 'actor',
    organizationId: 'org-a',
  };

  it('filters ordinary discovery before querying and applies immediate assignment revocation', async () => {
    const f = fixture();
    const first = await f.handler.getBrands({}, actor);
    expect(first.success).toBe(true);
    expect(JSON.stringify(first)).toContain('brand-a');
    expect(JSON.stringify(first)).not.toContain('brand-b');
    expect(f.findAll).toHaveBeenCalledWith(
      {
        where: {
          organizationId: 'org-a',
          isDeleted: false,
          id: { in: ['brand-a'] },
        },
      },
      {},
    );
    f.membership.brands = [];
    const revoked = await f.handler.getBrands(
      {},
      { ...actor, brandId: 'brand-a' },
    );
    expect(revoked).toEqual({
      success: true,
      creditsUsed: 0,
      data: {
        brandAccessMessage: BRAND_ACCESS_MISSING_MESSAGE,
        brands: [],
        organizationBrandCount: 2,
      },
    });
    expect(f.count).toHaveBeenCalledWith({
      isDeleted: false,
      organizationId: 'org-a',
    });
    expect(f.findAll).toHaveBeenLastCalledWith(
      { where: { organizationId: 'org-a', isDeleted: false, id: { in: [] } } },
      {},
    );
    expect(f.findMember).toHaveBeenCalledTimes(2);
  });

  it('reports missing access, not an empty organization, to a member with no assigned brand', async () => {
    const f = fixture();
    f.membership.brands = [];

    const brandsResult = await f.handler.getBrands({}, actor);
    expect(brandsResult.data).toMatchObject({
      brands: [],
      organizationBrandCount: 2,
    });
    expect(JSON.stringify(brandsResult)).not.toMatch(/create/i);

    const account = await f.handler.getAccount({ include: ['profile'] }, actor);
    expect(
      (account.data as { profile: Record<string, unknown> }).profile,
    ).toMatchObject({
      brandAccessMessage: BRAND_ACCESS_MISSING_MESSAGE,
      brandCount: 0,
      organizationBrandCount: 2,
    });
  });

  it('keeps the plain empty list when the organization has no brands', async () => {
    const f = fixture();
    f.membership.brands = [];
    f.count.mockResolvedValue(0);

    expect(await f.handler.getBrands({}, actor)).toEqual({
      creditsUsed: 0,
      data: { brands: [] },
      success: true,
    });
  });

  it('lists the brands assigned to a member without any access note', async () => {
    const f = fixture();

    const result = await f.handler.getBrands({}, actor);
    expect(result.data).toEqual({
      brands: [expect.objectContaining({ id: 'brand-a' })],
    });
    expect(f.count).not.toHaveBeenCalled();
  });

  it('gives denied selectors the same public result as nonexistent selectors', async () => {
    const f = fixture();
    expect(await f.handler.getBrands({ brand: 'brand-b' }, actor)).toEqual(
      await f.handler.getBrands({ brand: 'nonexistent' }, actor),
    );
    expect(
      JSON.stringify(await f.handler.getBrands({ brand: 'brand-b' }, actor)),
    ).not.toContain('brand-b');
  });

  it('caps a canonical owner API key before granting organization-wide discovery', async () => {
    const f = fixture();
    f.membership.role.key = MemberRole.OWNER;
    const result = await f.handler.getBrands(
      {},
      {
        ...actor,
        apiKeyContext: { isApiKey: true, apiKeyId: 'key-a', scopes: [] },
      },
    );
    expect(JSON.stringify(result)).toContain('brand-a');
    expect(JSON.stringify(result)).not.toContain('brand-b');
    expect(f.findAll).toHaveBeenLastCalledWith(
      {
        where: {
          organizationId: 'org-a',
          isDeleted: false,
          id: { in: ['brand-a'] },
        },
      },
      {},
    );
  });
});

describe('AgentWorkspaceToolHandler.starAsset', () => {
  interface StoredAsset {
    id: string;
    isDeleted: boolean;
    isFavorite: boolean;
    organizationId: string;
    scope?: string;
    userId?: string;
  }

  /** An in-memory asset table that honours the where-clause the handler sends. */
  function assetTable(rows: StoredAsset[]) {
    return {
      rows,
      service: {
        findOne: vi.fn(async (where: Partial<StoredAsset>) =>
          rows.find((row) =>
            Object.entries(where).every(
              ([key, value]) => row[key as keyof StoredAsset] === value,
            ),
          ),
        ),
        patch: vi.fn(async (id: string, update: { isFavorite?: boolean }) => {
          const row = rows.find((candidate) => candidate.id === id);
          if (row && update.isFavorite !== undefined) {
            row.isFavorite = update.isFavorite;
          }
          return row;
        }),
      },
    };
  }

  function seeded() {
    return assetTable([
      {
        id: 'asset-own',
        isDeleted: false,
        isFavorite: false,
        organizationId: 'org-1',
        scope: 'USER',
        userId: 'user-1',
      },
      {
        id: 'asset-shared',
        isDeleted: false,
        isFavorite: false,
        organizationId: 'org-1',
        scope: 'ORGANIZATION',
        userId: 'user-2',
      },
      {
        id: 'asset-personal-other',
        isDeleted: false,
        isFavorite: false,
        organizationId: 'org-1',
        scope: 'USER',
        userId: 'user-2',
      },
      {
        id: 'asset-gone',
        isDeleted: true,
        isFavorite: false,
        organizationId: 'org-1',
      },
      {
        id: 'asset-foreign',
        isDeleted: false,
        isFavorite: false,
        organizationId: 'org-2',
      },
    ]);
  }

  it('stars an asset of the caller organization, and unstars it on request', async () => {
    const table = seeded();
    const handler = buildHandler({ ingredients: table.service });

    const starred = await handler.starAsset({ assetId: 'asset-own' }, baseCtx);
    expect(starred).toEqual({
      creditsUsed: 0,
      data: { assetId: 'asset-own', isStarred: true },
      success: true,
    });
    expect(table.rows[0].isFavorite).toBe(true);

    const unstarred = await handler.starAsset(
      { assetId: 'asset-own', isStarred: false },
      baseCtx,
    );
    expect(unstarred.success).toBe(true);
    expect(table.rows[0].isFavorite).toBe(false);
  });

  it('leaves an asset of another organization and a deleted asset untouched', async () => {
    const table = seeded();
    const handler = buildHandler({ ingredients: table.service });

    for (const assetId of ['asset-foreign', 'asset-gone', 'asset-unknown']) {
      const result = await handler.starAsset({ assetId }, baseCtx);
      expect(result.success).toBe(false);
      expect(result.error).toBe(`Asset ${assetId} was not found.`);
    }
    expect(table.rows.some((row) => row.isFavorite)).toBe(false);
  });

  it("refuses another member's personal asset but stars an organization asset they own nothing of", async () => {
    const table = seeded();
    const handler = buildHandler({ ingredients: table.service });

    const personal = await handler.starAsset(
      { assetId: 'asset-personal-other' },
      baseCtx,
    );
    expect(personal.success).toBe(false);
    expect(personal.error).toBe('Asset asset-personal-other was not found.');
    expect(
      table.rows.find((row) => row.id === 'asset-personal-other')?.isFavorite,
    ).toBe(false);

    const shared = await handler.starAsset(
      { assetId: 'asset-shared' },
      baseCtx,
    );
    expect(shared.success).toBe(true);
    expect(
      table.rows.find((row) => row.id === 'asset-shared')?.isFavorite,
    ).toBe(true);
  });

  it('rejects a missing asset id and a non-boolean isStarred before reading anything', async () => {
    const table = seeded();
    const handler = buildHandler({ ingredients: table.service });

    const missing = await handler.starAsset({}, baseCtx);
    const invalid = await handler.starAsset(
      { assetId: 'asset-own', isStarred: 'yes' },
      baseCtx,
    );

    expect(missing.error).toBe('star_asset requires assetId.');
    expect(invalid.error).toBe('isStarred must be true or false.');
    expect(table.rows[0].isFavorite).toBe(false);
    expect(table.service.findOne).not.toHaveBeenCalled();
  });
});
