import { EditImageDto } from '@api/collections/images/dto/edit-image.dto';
import { ImageGenerationAdmissionService } from '@api/collections/images/services/image-generation-admission.service';
import { imageDispatchClaimsFixture } from '@api/collections/images/services/image-generation-dispatch-claim.fixture';
import { findMediaWithoutKey } from '@api/services/media-urls/stored-media.testing';
import { buildIdeogramImageEditInput } from '@api/services/prompt-builder/builders/replicate/ideogram-image-edit.builder';
import { generationKindsWithOff } from '@api/shared/services/generation-kind-access/generation-kind-access.testing';
import {
  IngredientCategory,
  IngredientStatus,
  RouterPriority,
} from '@genfeedai/contracts';
import { MODEL_KEYS } from '@genfeedai/contracts/constants';
import { testId } from '@helpers/testing/test-id.helper';
import {
  getTenantContext,
  isCrossOrgUnsafe,
  runWithTenantContext,
} from '@libs/prisma/tenant-context';
import { assertTenantScopedQuery } from '@libs/prisma/tenant-guard';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const primary = testId('edit', 1);
const secondary = testId('edit', 2);
const mask = testId('edit', 3);
const brandId = testId('edit', 4);
const organizationId = testId('edit', 5);
const model = MODEL_KEYS.REPLICATE_IDEOGRAM_AI_IDEOGRAM_4_5;
const ready = (id: string, width = 1024, height = 768) => ({
  id,
  organizationId,
  brandId,
  category: IngredientCategory.IMAGE,
  status: IngredientStatus.UPLOADED,
  s3Key: `images/${id}.png`,
  metadata: { width, height, extension: 'png' },
});
const findOne = vi.fn();
const resolveCharacterReferences = vi.fn();
const service = new ImageGenerationAdmissionService(
  generationKindsWithOff(),
  {} as never,
  { ingredientsEndpoint: 'https://cdn.example.com/ingredients' } as never,
  {} as never,
  { findOne } as never,
  {} as never,
  {} as never,
  { resolveCharacterReferences } as never,
  imageDispatchClaimsFixture() as never,
  { findStoredMedia: findMediaWithoutKey } as never,
);
const dto = (patch: Partial<EditImageDto> = {}) =>
  Object.assign(new EditImageDto(), {
    prompt: 'Change only the sign to OPEN',
    model,
    ...patch,
  });

beforeEach(() => {
  resolveCharacterReferences.mockReset();
  resolveCharacterReferences.mockResolvedValue({
    availableAvatarIds: new Set(),
    grantedAvatarOwners: new Map(),
    personaId: null,
  });
  findOne.mockReset();
  findOne.mockImplementation(async (query: { id: string }) => ready(query.id));
});

describe('Image editing admission and provider contract', () => {
  it('admits both editing contracts for Auto but excludes FLUX for masks, seeds, batches and incompatible source metadata', async () => {
    const flux = MODEL_KEYS.REPLICATE_BLACK_FOREST_LABS_FLUX_3_IMAGE_EDIT;
    const both = await service.admitCompatibleImageEdits(
      primary,
      dto({ model: undefined, size: 'source' }),
      organizationId,
      brandId,
    );
    expect([...both.keys()]).toEqual([model, flux]);
    expect(both.get(flux)?.recipe).toMatchObject({
      model: flux,
      resolution: '1k',
      aspectRatio: 'auto',
    });
    for (const patch of [
      { maskId: mask },
      { seed: 0 },
      { outputs: 2 },
      { size: '1536x640' as const },
    ]) {
      const compatible = await service.admitCompatibleImageEdits(
        primary,
        dto(patch),
        organizationId,
        brandId,
      );
      expect([...compatible.keys()]).toEqual([model]);
      expect(compatible.get(model)?.recipe).toMatchObject(patch);
    }
    findOne.mockImplementation(async (query: { id: string }) =>
      ready(query.id, 128, 128),
    );
    expect([
      ...(
        await service.admitCompatibleImageEdits(
          primary,
          dto(),
          organizationId,
          brandId,
        )
      ).keys(),
    ]).toEqual([model]);
  });
  it('fails Auto admission on foreign sources and incompatible settings without broadening eligibility', async () => {
    findOne.mockResolvedValue(null);
    await expect(
      service.admitCompatibleImageEdits(
        primary,
        dto(),
        organizationId,
        brandId,
      ),
    ).rejects.toThrow();
    findOne.mockImplementation(async (query: { id: string }) =>
      ready(query.id),
    );
    await expect(
      service.admitCompatibleImageEdits(
        primary,
        dto({ maskId: mask, resolution: '1k' }),
        organizationId,
        brandId,
      ),
    ).rejects.toThrow();
  });
  it('validates the Auto editing flag and priority', async () => {
    expect(
      await validate(
        plainToInstance(EditImageDto, {
          prompt: 'Edit',
          autoSelectModel: true,
          prioritize: RouterPriority.QUALITY,
        }),
      ),
    ).toEqual([]);
    const errors = await validate(
      plainToInstance(EditImageDto, {
        prompt: 'Edit',
        autoSelectModel: 'yes',
        prioritize: 'random',
      }),
    );
    expect(errors.map((error) => error.property)).toEqual(
      expect.arrayContaining(['autoSelectModel', 'prioritize']),
    );
  });
  it('preserves source order and sends only the verified editing fields with one native batch', async () => {
    const editing = await service.admitImageEdit(
      primary,
      dto({
        references: [secondary],
        maskId: mask,
        size: '1536x640',
        outputs: 8,
        seed: 0,
      }),
      organizationId,
      brandId,
    );
    expect(editing).toMatchObject({
      width: 1024,
      height: 768,
      size: 'source',
      recipe: {
        sourceIds: [primary, secondary],
        maskId: mask,
        outputs: 8,
        quality: 'medium',
        seed: 0,
      },
    });
    expect(buildIdeogramImageEditInput(dto().prompt, editing, 8, 0)).toEqual({
      prompt: 'Change only the sign to OPEN',
      images: [primary, secondary].map(
        (id) => `https://cdn.example.com/ingredients/images/${id}`,
      ),
      mask: `https://cdn.example.com/ingredients/images/${mask}`,
      size: 'source',
      quality: 'medium',
      num_images: 8,
      seed: 0,
    });
    expect(findOne).toHaveBeenCalledWith(
      {
        id: mask,
        organizationId,
        brandId,
        category: IngredientCategory.IMAGE,
        isDeleted: false,
      },
      expect.any(Array),
    );
  });
  it.each([primary, secondary, mask])(
    'fails closed when any primary/reference/mask is missing or foreign (%s)',
    async (id) => {
      findOne.mockImplementation(async (query: { id: string }) =>
        query.id === id ? null : ready(query.id),
      );
      await expect(
        service.admitImageEdit(
          primary,
          dto({ references: [secondary], maskId: mask }),
          organizationId,
          brandId,
        ),
      ).rejects.toThrow('Editing image not found');
    },
  );
  it('rejects processing and dimensionless sources', async () => {
    findOne.mockResolvedValue({
      ...ready(primary),
      status: IngredientStatus.PROCESSING,
    });
    await expect(
      service.admitImageEdit(primary, dto(), organizationId, brandId),
    ).rejects.toThrow('finish processing');
    findOne.mockResolvedValue({
      ...ready(primary),
      metadata: { width: 0, height: 768 },
    });
    await expect(
      service.admitImageEdit(primary, dto(), organizationId, brandId),
    ).rejects.toThrow('finish processing');
  });
  it('rejects a mask that does not match the primary dimensions', async () => {
    findOne.mockImplementation(async (query: { id: string }) =>
      ready(query.id, query.id === mask ? 512 : 1024),
    );
    await expect(
      service.admitImageEdit(
        primary,
        dto({ maskId: mask }),
        organizationId,
        brandId,
      ),
    ).rejects.toThrow('dimensions must match');
  });
  it.each([
    { references: [primary] },
    {
      references: [
        secondary,
        mask,
        testId('edit', 6),
        testId('edit', 7),
        testId('edit', 8),
      ],
    },
    { outputs: 9 },
    { outputs: 1.5 },
    { seed: -1 },
    { size: '2048x2048' },
    { prompt: '  ' },
  ])(
    'rejects invalid editing inputs before asset lookup: %j',
    async (patch) => {
      findOne.mockClear();
      await expect(
        service.admitImageEdit(
          primary,
          dto(patch as Partial<EditImageDto>),
          organizationId,
          brandId,
        ),
      ).rejects.toThrow();
      expect(findOne).not.toHaveBeenCalled();
    },
  );
  it('does not expose generation-only or provider parameters on its DTO', async () => {
    const request = plainToInstance(EditImageDto, {
      prompt: 'Change the colour',
      providerInput: { images: ['https://foreign.example/image'] },
      harness: true,
      operation: 'image-edit',
    });
    const errors = await validate(request, {
      whitelist: true,
      forbidNonWhitelisted: true,
    });
    expect(errors.map((error) => error.property)).toEqual(
      expect.arrayContaining(['providerInput', 'harness', 'operation']),
    );
  });
});

describe('FLUX.3 model-specific admission', () => {
  const fluxDto = (patch: Partial<EditImageDto> = {}) =>
    dto({
      model: MODEL_KEYS.REPLICATE_BLACK_FOREST_LABS_FLUX_3_IMAGE_EDIT,
      ...patch,
    });
  it.each([
    { maskId: mask },
    { seed: 0 },
    { size: 'source' },
    { outputs: 2 },
    { resolution: '8k' },
    { aspectRatio: '6:7' },
  ])(
    'rejects unsupported controls before any source lookup: %j',
    async (patch) => {
      await expect(
        service.admitImageEdit(
          primary,
          fluxDto(patch as Partial<EditImageDto>),
          organizationId,
          brandId,
        ),
      ).rejects.toThrow('FLUX.3');
      expect(findOne).not.toHaveBeenCalled();
    },
  );
  it.each([
    [255, 256],
    [256, 255],
    [4001, 4000],
  ])('rejects provider source dimensions %sx%s', async (width, height) => {
    findOne.mockResolvedValue(ready(primary, width, height));
    await expect(
      service.admitImageEdit(primary, fluxDto(), organizationId, brandId),
    ).rejects.toThrow('16 megapixels');
  });
  it.each([
    [256, 256],
    [4000, 4000],
  ])(
    'accepts provider boundary %sx%s and persists native controls',
    async (width, height) => {
      findOne.mockResolvedValue(ready(primary, width, height));
      const editing = await service.admitImageEdit(
        primary,
        fluxDto({ resolution: '1.5k', aspectRatio: 'auto' }),
        organizationId,
        brandId,
      );
      expect(editing.recipe).toMatchObject({
        outputs: 1,
        resolution: '1.5k',
        aspectRatio: 'auto',
        grounding: false,
      });
      expect(editing.recipe).not.toHaveProperty('quality');
      expect(editing.recipe).not.toHaveProperty('size');
    },
  );
  it('accepts ten ordered sources but rejects eleven before lookup', async () => {
    const references = Array.from({ length: 9 }, (_, i) =>
      testId('flux', i + 10),
    );
    const editing = await service.admitImageEdit(
      primary,
      fluxDto({ references }),
      organizationId,
      brandId,
    );
    expect(editing.sourceIds).toEqual([primary, ...references]);
    findOne.mockClear();
    await expect(
      service.admitImageEdit(
        primary,
        fluxDto({ references: [...references, testId('flux', 30)] }),
        organizationId,
        brandId,
      ),
    ).rejects.toThrow();
    expect(findOne).not.toHaveBeenCalled();
  });
  it.each(['svg', 'avif', ''])(
    'rejects unsupported or unknown source formats %s',
    async (extension) => {
      findOne.mockResolvedValue({
        ...ready(primary),
        metadata: { width: 1024, height: 768, extension },
      });
      await expect(
        service.resolveFlux3References(organizationId, brandId, [primary]),
      ).rejects.toThrow('JPEG');
    },
  );
  it('scopes ordinary generation references and fails on unresolved images', async () => {
    await service.resolveFlux3References(organizationId, brandId, [primary]);
    expect(findOne).toHaveBeenCalledWith(
      {
        id: primary,
        organizationId,
        brandId,
        isDeleted: false,
        category: IngredientCategory.IMAGE,
      },
      expect.any(Array),
    );
    findOne.mockResolvedValue(null);
    await expect(
      service.resolveFlux3References(organizationId, brandId, [secondary]),
    ).rejects.toThrow('not found');
  });

  it('resolves a shared character reference owned by another brand for FLUX.3 (#6009)', async () => {
    const avatar = testId('edit', 6);
    resolveCharacterReferences.mockResolvedValue({
      availableAvatarIds: new Set([avatar]),
      grantedAvatarOwners: new Map(),
      personaId: 'persona-1',
    });

    await expect(
      service.resolveFlux3References(organizationId, brandId, [avatar]),
    ).resolves.toEqual([
      `https://cdn.example.com/ingredients/images/${avatar}`,
    ]);

    const query = findOne.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(query.organizationId).toBe(organizationId);
    expect(query).not.toHaveProperty('brandId');
  });

  it('reads a granted character reference from its owning organization only (#6037)', async () => {
    const avatar = testId('edit', 8);
    resolveCharacterReferences.mockResolvedValue({
      availableAvatarIds: new Set([avatar]),
      grantedAvatarOwners: new Map([[avatar, 'org-owner']]),
      personaId: 'persona-g',
    });

    await service.resolveFlux3References(organizationId, brandId, [avatar]);

    const query = findOne.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(query.organizationId).toBe('org-owner');
    expect(query).not.toHaveProperty('brandId');
  });

  it('keeps FLUX.3 references brand-scoped when they are not a shared character image', async () => {
    const image = testId('edit', 7);

    await service.resolveFlux3References(organizationId, brandId, [image]);

    expect(findOne.mock.calls[0]?.[0]).toMatchObject({ brandId });
  });
  it('admits and completes an edit with a character shared to the editing brand (#6075)', async () => {
    const avatar = testId('edit', 9);
    resolveCharacterReferences.mockResolvedValue({
      availableAvatarIds: new Set([avatar]),
      grantedAvatarOwners: new Map([[avatar, 'org-owner']]),
      personaId: 'persona-shared',
    });
    findOne.mockImplementation(async (query: { id: string }) =>
      query.id === avatar
        ? { ...ready(avatar), organizationId: 'org-owner', brandId: 'brand-a' }
        : ready(query.id),
    );

    const editing = await service.admitImageEdit(
      primary,
      dto({ references: [avatar] }),
      organizationId,
      brandId,
    );

    expect(editing.personaId).toBe('persona-shared');
    expect(editing.sourceIds).toEqual([primary, avatar]);
    const avatarQuery = findOne.mock.calls
      .map(([query]) => query as Record<string, unknown>)
      .find((query) => query.id === avatar);
    expect(avatarQuery?.organizationId).toBe('org-owner');
    expect(avatarQuery).not.toHaveProperty('brandId');
    const sourceQuery = findOne.mock.calls
      .map(([query]) => query as Record<string, unknown>)
      .find((query) => query.id === primary);
    expect(sourceQuery).toMatchObject({ brandId, organizationId });
  });

  it('still rejects an edit with an unshared foreign character (#6075)', async () => {
    const foreign = testId('edit', 10);
    resolveCharacterReferences.mockRejectedValue(
      new Error('character not available'),
    );

    await expect(
      service.admitImageEdit(
        primary,
        dto({ references: [foreign] }),
        organizationId,
        brandId,
      ),
    ).rejects.toThrow('character not available');
    expect(findOne).not.toHaveBeenCalled();
  });

  it('passes the CLOUD tenant guard: only a granted character leaves the request tenant (#6037)', async () => {
    const avatar = testId('edit', 11);
    resolveCharacterReferences.mockResolvedValue({
      availableAvatarIds: new Set([avatar]),
      grantedAvatarOwners: new Map([[avatar, 'org-owner']]),
      personaId: 'persona-shared',
    });
    const crossOrgById = new Map<string, boolean>();
    findOne.mockImplementation(async (query: { id: string }) => {
      crossOrgById.set(query.id, isCrossOrgUnsafe());
      assertTenantScopedQuery({
        args: { where: query },
        isCloud: true,
        model: 'Ingredient',
        operation: 'findFirst',
        tenantModelNames: new Set(['Ingredient']),
      });
      return query.id === avatar
        ? { ...ready(avatar), organizationId: 'org-owner' }
        : ready(query.id);
    });

    await expect(
      runWithTenantContext({ organizationId }, () =>
        service.admitImageEdit(
          primary,
          dto({ references: [avatar] }),
          organizationId,
          brandId,
        ),
      ),
    ).resolves.toMatchObject({ personaId: 'persona-shared' });

    expect(crossOrgById.get(avatar)).toBe(true);
    expect(crossOrgById.get(primary)).toBe(false);
  });

  it('keeps an own-organization source inside the tenant guard when no character is granted', async () => {
    findOne.mockImplementation(async (query: { id: string }) => {
      assertTenantScopedQuery({
        args: { where: query },
        isCloud: true,
        model: 'Ingredient',
        operation: 'findFirst',
        tenantModelNames: new Set(['Ingredient']),
      });
      expect(isCrossOrgUnsafe()).toBe(false);
      return ready(query.id);
    });

    await expect(
      runWithTenantContext({ organizationId }, () =>
        service.resolveFlux3References(organizationId, brandId, [secondary]),
      ),
    ).resolves.toHaveLength(1);
  });
});

describe('Image editing source URLs with authorized delivery off', () => {
  it('links each stored file, a granted avatar inside its own organization', async () => {
    const grantedOwner = testId('edit', 7);
    const owners = new Map([
      [primary, organizationId],
      [secondary, grantedOwner],
    ]);
    const unsigned = new ImageGenerationAdmissionService(
      generationKindsWithOff(),
      {} as never,
      { cdnUrl: 'https://cdn.example.com' } as never,
      {} as never,
      { findOne } as never,
      {} as never,
      {} as never,
      { resolveCharacterReferences } as never,
      imageDispatchClaimsFixture() as never,
      {
        findStoredMedia: async (owner: string, id: string) =>
          owners.get(id) === owner &&
          (getTenantContext()?.organizationId ?? organizationId) === owner
            ? { id, objectKey: `ingredients/images/file-of-${id}` }
            : null,
      } as never,
    );
    resolveCharacterReferences.mockResolvedValue({
      availableAvatarIds: new Set([secondary]),
      grantedAvatarOwners: new Map([[secondary, grantedOwner]]),
      personaId: null,
    });

    const admitted = await runWithTenantContext({ organizationId }, () =>
      unsigned.admitImageEdit(
        primary,
        dto({ references: [secondary] }),
        organizationId,
        brandId,
      ),
    );

    expect(admitted.sourceUrls).toEqual([
      `https://cdn.example.com/ingredients/images/file-of-${primary}`,
      `https://cdn.example.com/ingredients/images/file-of-${secondary}`,
    ]);
  });
});

describe('Image editing source URLs under authorized media delivery (#4895)', () => {
  const grantedOwner = testId('edit', 6);
  const issueServerPublish = vi.fn(
    async (owner: string, ids: readonly string[]) =>
      new Map(ids.map((id) => [id, `https://signed.test/${owner}/${id}`])),
  );
  const authorized = new ImageGenerationAdmissionService(
    generationKindsWithOff(),
    {} as never,
    {
      ingredientsEndpoint: 'https://cdn.example.com/ingredients',
      isAuthorizedMediaDeliveryEnabled: true,
    } as never,
    {} as never,
    { findOne } as never,
    {} as never,
    {} as never,
    { resolveCharacterReferences } as never,
    imageDispatchClaimsFixture() as never,
    { issueServerPublish } as never,
  );

  beforeEach(() => {
    issueServerPublish.mockClear();
  });

  it('mints source and mask URLs from stored keys, never from the ingredient id path', async () => {
    const admitted = await authorized.admitImageEdit(
      primary,
      dto({ maskId: mask, references: [secondary] }),
      organizationId,
      brandId,
    );
    expect(admitted.sourceUrls).toEqual([
      `https://signed.test/${organizationId}/${primary}`,
      `https://signed.test/${organizationId}/${secondary}`,
    ]);
    expect(admitted.maskUrl).toBe(
      `https://signed.test/${organizationId}/${mask}`,
    );
    expect(JSON.stringify(admitted.sourceUrls)).not.toContain('cdn.example');
  });

  it('mints a granted character avatar from its owning organization', async () => {
    resolveCharacterReferences.mockResolvedValue({
      availableAvatarIds: new Set([secondary]),
      grantedAvatarOwners: new Map([[secondary, grantedOwner]]),
      personaId: null,
    });
    findOne.mockImplementation(async (query: { id: string }) => ({
      ...ready(query.id),
      organizationId: query.id === secondary ? grantedOwner : organizationId,
    }));
    const admitted = await authorized.admitImageEdit(
      primary,
      dto({ references: [secondary] }),
      organizationId,
      brandId,
    );
    expect(admitted.sourceUrls).toEqual([
      `https://signed.test/${organizationId}/${primary}`,
      `https://signed.test/${grantedOwner}/${secondary}`,
    ]);
  });

  it('fails closed when the issuer rejects a source', async () => {
    issueServerPublish.mockRejectedValueOnce(new Error('unavailable'));
    await expect(
      authorized.admitImageEdit(primary, dto(), organizationId, brandId),
    ).rejects.toThrow('unavailable');
  });

  it('fails closed without an issuer instead of falling back to the id path', async () => {
    const withoutIssuer = new ImageGenerationAdmissionService(
      generationKindsWithOff(),
      {} as never,
      {
        ingredientsEndpoint: 'https://cdn.example.com/ingredients',
        isAuthorizedMediaDeliveryEnabled: true,
      } as never,
      {} as never,
      { findOne } as never,
      {} as never,
      {} as never,
      { resolveCharacterReferences } as never,
      imageDispatchClaimsFixture() as never,
    );
    await expect(
      withoutIssuer.admitImageEdit(primary, dto(), organizationId, brandId),
    ).rejects.toThrow('Authorized media issuer is unavailable');
  });
});

describe('MAI-Image editing admission', () => {
  const mai = MODEL_KEYS.FAL_MAI_IMAGE_2_7_EDIT;
  const maiFlash = MODEL_KEYS.FAL_MAI_IMAGE_2_7_FLASH_EDIT;

  it.each([mai, maiFlash])(
    'admits %s with its own recipe, one output and the fitted source size',
    async (key) => {
      findOne.mockImplementation(async (query: { id: string }) =>
        ready(query.id, 576, 1024),
      );
      const editing = await service.admitImageEdit(
        primary,
        dto({ model: key, references: [secondary], size: 'source' }),
        organizationId,
        brandId,
      );
      expect(editing.recipe).toEqual({
        contractVersion: 'mai-image-edit-2026-11-24',
        operation: 'image-edit',
        model: key,
        sourceIds: [primary, secondary],
        outputs: 1,
      });
      // 576x1024 is under fal's 768 px minimum; billing and dispatch use the fitted size.
      expect([editing.width, editing.height]).toEqual([768, 1360]);
      expect(editing.sourceUrls).toHaveLength(2);
    },
  );

  it('caps a large source at fal limit so billing never rests on unrendered pixels', async () => {
    findOne.mockImplementation(async (query: { id: string }) =>
      ready(query.id, 4000, 3000),
    );
    const editing = await service.admitImageEdit(
      primary,
      dto({ model: mai }),
      organizationId,
      brandId,
    );
    expect(editing.width * editing.height).toBeLessThanOrEqual(4_194_304);
    expect(editing.width % 16).toBe(0);
    expect(editing.height % 16).toBe(0);
  });

  it.each([
    ['a mask', { maskId: mask }],
    ['a seed', { seed: 7 }],
    ['two outputs', { outputs: 2 }],
    ['a fixed size', { size: '1536x640' as const }],
    ['a native resolution', { resolution: '1k' }],
    ['an aspect ratio', { aspectRatio: '1:1' }],
  ])('refuses %s instead of dropping it', async (_name, patch) => {
    await expect(
      service.admitImageEdit(
        primary,
        dto({ model: mai, ...patch }),
        organizationId,
        brandId,
      ),
    ).rejects.toThrow('MAI-Image edits take one output');
  });

  it('accepts five sources and refuses six', async () => {
    const ids = [1, 2, 3, 4, 5, 6].map((index) => testId('mai', index));
    const editing = await service.admitImageEdit(
      ids[0],
      dto({ model: mai, references: ids.slice(1, 5) }),
      organizationId,
      brandId,
    );
    expect(editing.sourceIds).toHaveLength(5);
    await expect(
      service.admitImageEdit(
        ids[0],
        dto({ model: mai, references: ids.slice(1) }),
        organizationId,
        brandId,
      ),
    ).rejects.toThrow('one to five distinct source images and one output');
  });
});
