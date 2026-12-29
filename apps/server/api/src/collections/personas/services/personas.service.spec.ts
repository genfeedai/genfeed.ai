import { PersonaGrantReadService } from '@api/collections/personas/services/persona-grant-read.service';
import { PersonasService } from '@api/collections/personas/services/personas.service';
import { brandAvailabilityWhere } from '@api/collections/personas/utils/persona-availability.util';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import { ValidationException } from '@api/exceptions/validation.exception';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { uniqueViolation } from '@api/shared/testing/unique-violation.fixture';
import { PersonaAvailabilityMode } from '@genfeedai/contracts';
import { testId } from '@helpers/testing/test-id.helper';
import { LoggerService } from '@libs/logger/logger.service';
import {
  getBrandLimit,
  getFullBrandLimit,
  runWithBrandLimit,
} from '@libs/prisma/brand-limit.context';
import { ForbiddenException } from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';

describe('PersonasService', () => {
  let service: PersonasService;
  const grantReads = {
    findForBrand: vi.fn(),
    findHandleGrants: vi.fn(),
    findLinkedOutputs: vi.fn(),
    findReferenceGrants: vi.fn(),
    listForBrand: vi.fn(),
  };
  const logger = {
    debug: vi.fn(),
    error: vi.fn(),
    log: vi.fn(),
    warn: vi.fn(),
  };
  let prisma: {
    $queryRaw: ReturnType<typeof vi.fn>;
    $transaction: ReturnType<typeof vi.fn>;
    brand: {
      count: ReturnType<typeof vi.fn>;
      findFirst: ReturnType<typeof vi.fn>;
      findMany: ReturnType<typeof vi.fn>;
    };
    ingredient: {
      findFirst: ReturnType<typeof vi.fn>;
      findMany: ReturnType<typeof vi.fn>;
    };
    libraryElement: { findMany: ReturnType<typeof vi.fn> };
    libraryElementReference: { findMany: ReturnType<typeof vi.fn> };
    member: { findFirst: ReturnType<typeof vi.fn> };
    persona: {
      create: ReturnType<typeof vi.fn>;
      findFirst: ReturnType<typeof vi.fn>;
      findMany: ReturnType<typeof vi.fn>;
      update: ReturnType<typeof vi.fn>;
    };
    personaAvailabilityAudit: { create: ReturnType<typeof vi.fn> };
    personaGrant: { findMany: ReturnType<typeof vi.fn> };
    personaReference: { createMany: ReturnType<typeof vi.fn> };
  };

  beforeEach(async () => {
    grantReads.findForBrand.mockReset().mockResolvedValue(null);
    grantReads.findHandleGrants.mockReset().mockResolvedValue([]);
    grantReads.findReferenceGrants.mockReset().mockResolvedValue([]);
    grantReads.findLinkedOutputs.mockReset().mockResolvedValue([]);
    grantReads.listForBrand.mockReset().mockResolvedValue([]);
    prisma = {
      $queryRaw: vi.fn().mockResolvedValue([]),
      $transaction: vi.fn(),
      brand: {
        count: vi.fn(),
        findFirst: vi.fn().mockResolvedValue({ id: 'brand-a' }),
        findMany: vi.fn().mockResolvedValue([]),
      },
      ingredient: {
        findFirst: vi.fn(),
        findMany: vi.fn().mockResolvedValue([]),
      },
      libraryElement: { findMany: vi.fn().mockResolvedValue([]) },
      libraryElementReference: { findMany: vi.fn().mockResolvedValue([]) },
      member: { findFirst: vi.fn() },
      persona: {
        create: vi.fn(),
        findFirst: vi.fn(),
        findMany: vi.fn().mockResolvedValue([]),
        update: vi.fn(),
      },
      personaAvailabilityAudit: { create: vi.fn() },
      personaGrant: { findMany: vi.fn().mockResolvedValue([]) },
      personaReference: { createMany: vi.fn().mockResolvedValue({ count: 1 }) },
    };
    prisma.$transaction.mockImplementation(
      async (callback: (tx: typeof prisma) => Promise<unknown>) =>
        callback(prisma),
    );

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        PersonasService,
        { provide: PersonaGrantReadService, useValue: grantReads },
        { provide: PrismaService, useValue: prisma },
        {
          provide: LoggerService,
          useValue: logger,
        },
      ],
    }).compile();

    service = module.get(PersonasService);
  });

  it('rejects invalid handles before writing', async () => {
    await expect(
      service.create({
        handle: 'anna doe',
        label: 'Anna',
        organizationId: testId('org'),
        userId: testId('user'),
      }),
    ).rejects.toBeInstanceOf(ValidationException);
    expect(prisma.persona.create).not.toHaveBeenCalled();
  });

  it('maps a unique-handle Prisma conflict to a validation error', async () => {
    prisma.persona.create.mockRejectedValue(
      uniqueViolation('personas_org_brand_handle_live_key'),
    );

    await expect(
      service.create({
        brandId: testId('brand'),
        handle: 'anna',
        label: 'Anna',
        organizationId: testId('org'),
        userId: testId('user'),
      }),
    ).rejects.toBeInstanceOf(ValidationException);
  });
  it('reuses a completed brand image as the character reference', async () => {
    prisma.ingredient.findMany.mockResolvedValue([{ id: 'image-1' }]);
    const create = vi
      .spyOn(service, 'create')
      .mockResolvedValue({ id: 'persona-1' } as Awaited<
        ReturnType<PersonasService['create']>
      >);
    await service.createFromApprovedSheet({
      assetId: 'image-1',
      brandId: 'brand-1',
      organizationId: 'org-1',
      userId: 'user-1',
      handle: 'anna',
      label: 'Anna',
    });
    expect(prisma.ingredient.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          id: { in: ['image-1'] },
          brandId: 'brand-1',
          organizationId: 'org-1',
          isDeleted: false,
          category: { in: ['IMAGE', 'IMAGE_EDIT'] },
          status: { in: ['GENERATED', 'UPLOADED', 'VALIDATED'] },
        }),
      }),
    );
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({
        avatarIngredientId: 'image-1',
        handle: 'anna',
      }),
    );
    // The approved image is also stored as the primary reference.
    expect(prisma.personaReference.createMany).toHaveBeenCalledWith({
      data: [
        {
          ingredientId: 'image-1',
          organizationId: 'org-1',
          personaId: 'persona-1',
          position: 0,
        },
      ],
      skipDuplicates: true,
    });
  });
  it('rejects missing, deleted, foreign-brand or unfinished source images before saving', async () => {
    prisma.ingredient.findMany.mockResolvedValue([]);
    const create = vi.spyOn(service, 'create');
    await expect(
      service.createFromApprovedSheet({
        assetId: 'foreign-image',
        brandId: 'brand-1',
        organizationId: 'org-1',
        userId: 'user-1',
        handle: 'anna',
        label: 'Anna',
      }),
    ).rejects.toBeInstanceOf(ValidationException);
    expect(create).not.toHaveBeenCalled();
    expect(prisma.personaReference.createMany).not.toHaveBeenCalled();
  });

  it('refuses a brand of another organization and stores no character', async () => {
    // The image lookup is scoped to the caller's organization, so a brand id
    // of another organization matches no image of that brand.
    prisma.ingredient.findMany.mockImplementation(
      async ({ where }: { where: { organizationId: string } }) =>
        where.organizationId === 'org-other' ? [{ id: 'image-1' }] : [],
    );
    const create = vi.spyOn(service, 'create');

    await expect(
      service.createFromApprovedSheet({
        assetId: 'image-1',
        brandId: 'brand-of-org-other',
        organizationId: 'org-1',
        userId: 'user-1',
        handle: 'anna',
        label: 'Anna',
      }),
    ).rejects.toBeInstanceOf(ValidationException);
    expect(prisma.ingredient.findMany.mock.calls[0]?.[0]?.where).toMatchObject({
      brandId: 'brand-of-org-other',
      organizationId: 'org-1',
    });
    expect(create).not.toHaveBeenCalled();
    expect(prisma.personaReference.createMany).not.toHaveBeenCalled();
  });

  it('resolves brand-scoped character handles to canonical stills', async () => {
    prisma.persona.findMany.mockResolvedValue([
      { avatarIngredientId: 'character-1', handle: 'anna' },
    ]);

    await expect(
      service.resolveCharacterHandles({
        brandId: 'brand-1',
        handles: ['Anna', 'anna'],
        organizationId: 'org-1',
      }),
    ).resolves.toEqual({
      characters: [{ handle: 'anna', ingredientIds: ['character-1'] }],
      resolvedIngredientIds: ['character-1'],
      unresolvedHandles: [],
    });
    expect(prisma.persona.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          AND: [brandAvailabilityWhere('brand-1')],
          handle: { in: ['anna'] },
          isDeleted: false,
          organizationId: 'org-1',
        }),
      }),
    );
  });

  it('resolves each handle to all of its live references, handles in request order', async () => {
    prisma.persona.findMany.mockResolvedValue([
      {
        avatarIngredientId: 'bob-1',
        handle: 'bob',
        id: 'persona-bob',
        references: [
          {
            ingredient: { isDeleted: false },
            ingredientId: 'bob-2',
            position: 1,
          },
          {
            ingredient: { isDeleted: false },
            ingredientId: 'bob-1',
            position: 0,
          },
        ],
      },
      {
        avatarIngredientId: 'anna-1',
        handle: 'anna',
        id: 'persona-anna',
        references: [
          {
            ingredient: { isDeleted: false },
            ingredientId: 'anna-1',
            position: 0,
          },
          {
            ingredient: { isDeleted: true },
            ingredientId: 'anna-x',
            position: 1,
          },
          {
            ingredient: { isDeleted: false },
            ingredientId: 'shared',
            position: 2,
          },
        ],
      },
      {
        avatarIngredientId: 'legacy',
        handle: 'cleo',
        id: 'persona-cleo',
        references: [],
      },
    ]);
    grantReads.findHandleGrants.mockResolvedValue([
      {
        persona: {
          avatarIngredientId: 'dan-1',
          handle: 'dan',
          id: 'persona-dan',
          references: [
            {
              ingredient: { isDeleted: false },
              ingredientId: 'dan-1',
              position: 0,
            },
            {
              ingredient: { isDeleted: false },
              ingredientId: 'shared',
              position: 1,
            },
          ],
        },
      },
    ]);

    await expect(
      service.resolveCharacterHandles({
        brandId: 'brand-1',
        handles: ['anna', 'Bob', 'dan', 'cleo', 'anna'],
        organizationId: 'org-1',
      }),
    ).resolves.toEqual({
      characters: [
        { handle: 'anna', ingredientIds: ['anna-1', 'shared'] },
        { handle: 'bob', ingredientIds: ['bob-1', 'bob-2'] },
        { handle: 'dan', ingredientIds: ['dan-1', 'shared'] },
        { handle: 'cleo', ingredientIds: ['legacy'] },
      ],
      resolvedIngredientIds: [
        'anna-1',
        'shared',
        'bob-1',
        'bob-2',
        'dan-1',
        'legacy',
      ],
      unresolvedHandles: [],
    });
  });

  it('names a handle whose every reference is in the trash', async () => {
    prisma.persona.findMany.mockResolvedValue([
      {
        avatarIngredientId: null,
        handle: 'anna',
        references: [
          {
            ingredient: { isDeleted: true },
            ingredientId: 'anna-1',
            position: 0,
          },
        ],
      },
    ]);

    await expect(
      service.resolveCharacterHandles({
        brandId: 'brand-1',
        handles: ['anna'],
        organizationId: 'org-1',
      }),
    ).resolves.toEqual({
      characters: [],
      resolvedIngredientIds: [],
      unresolvedHandles: ['anna'],
    });
  });

  it('names handles that are missing or have no canonical still', async () => {
    prisma.persona.findMany.mockResolvedValue([
      { avatarIngredientId: null, handle: 'blank' },
    ]);

    await expect(
      service.resolveCharacterHandles({
        brandId: 'brand-1',
        handles: ['blank', 'ghost'],
        organizationId: 'org-1',
      }),
    ).resolves.toEqual({
      characters: [],
      resolvedIngredientIds: [],
      unresolvedHandles: ['blank', 'ghost'],
    });
  });

  describe('brand availability (#6009)', () => {
    const orgId = 'org-1';
    const adminMember = { role: { key: 'owner' } };
    const ownedPersona = {
      availabilityMode: PersonaAvailabilityMode.OWNING_BRAND,
      availableBrandIds: [] as string[],
      brandId: 'brand-a',
      handle: 'anna',
      id: 'persona-1',
      organizationId: orgId,
    };

    it('lists mentions owned by the brand, shared to all brands, or listing it', async () => {
      prisma.persona.findMany.mockResolvedValue([
        {
          avatarIngredientId: 'img-1',
          handle: 'anna',
          id: 'p1',
          label: 'Anna',
        },
      ]);

      await service.listCharacterMentions({
        brandId: 'brand-b',
        organizationId: orgId,
      });

      expect(prisma.persona.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            AND: [
              {
                OR: [
                  { brandId: 'brand-b' },
                  { availabilityMode: PersonaAvailabilityMode.ALL_BRANDS },
                  {
                    availabilityMode: PersonaAvailabilityMode.SELECTED_BRANDS,
                    availableBrandIds: { has: 'brand-b' },
                  },
                ],
              },
            ],
            isDeleted: false,
            organizationId: orgId,
          }),
        }),
      );
    });

    it('defaults new characters to the owning brand only', async () => {
      prisma.ingredient.findMany.mockResolvedValue([{ id: 'image-1' }]);
      const create = vi
        .spyOn(service, 'create')
        .mockResolvedValue({ id: 'persona-1' } as Awaited<
          ReturnType<PersonasService['create']>
        >);

      await service.createFromApprovedSheet({
        assetId: 'image-1',
        brandId: 'brand-a',
        handle: 'anna',
        label: 'Anna',
        organizationId: orgId,
        userId: 'user-1',
      });

      expect(create).toHaveBeenCalledWith(
        expect.objectContaining({
          availabilityMode: PersonaAvailabilityMode.OWNING_BRAND,
          availableBrandIds: [],
        }),
      );
      expect(prisma.member.findFirst).not.toHaveBeenCalled();
    });

    it('applies an all-brands choice at creation for an admin', async () => {
      prisma.ingredient.findMany.mockResolvedValue([{ id: 'image-1' }]);
      prisma.member.findFirst.mockResolvedValue(adminMember);
      prisma.brand.findMany.mockResolvedValue([
        { id: 'brand-a' },
        { id: 'brand-b' },
      ]);
      const create = vi
        .spyOn(service, 'create')
        .mockResolvedValue({ id: 'persona-1' } as Awaited<
          ReturnType<PersonasService['create']>
        >);

      await service.createFromApprovedSheet({
        assetId: 'image-1',
        availability: { mode: PersonaAvailabilityMode.ALL_BRANDS },
        brandId: 'brand-a',
        handle: 'anna',
        label: 'Anna',
        organizationId: orgId,
        userId: 'user-1',
      });

      expect(create).toHaveBeenCalledWith(
        expect.objectContaining({
          availabilityMode: PersonaAvailabilityMode.ALL_BRANDS,
        }),
      );
    });

    it('refuses sharing at creation for a member who is not owner or admin', async () => {
      prisma.ingredient.findMany.mockResolvedValue([{ id: 'image-1' }]);
      prisma.member.findFirst.mockResolvedValue({ role: { key: 'creator' } });
      const create = vi.spyOn(service, 'create');

      await expect(
        service.createFromApprovedSheet({
          assetId: 'image-1',
          availability: { mode: PersonaAvailabilityMode.ALL_BRANDS },
          brandId: 'brand-a',
          handle: 'anna',
          label: 'Anna',
          organizationId: orgId,
          userId: 'user-1',
        }),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(create).not.toHaveBeenCalled();
    });

    it('rejects a new handle that a shared character already uses in the brand', async () => {
      prisma.ingredient.findMany.mockResolvedValue([{ id: 'image-1' }]);
      prisma.persona.findMany.mockResolvedValue([
        {
          availabilityMode: PersonaAvailabilityMode.ALL_BRANDS,
          availableBrandIds: [],
          brandId: 'brand-b',
        },
      ]);
      prisma.brand.findMany.mockResolvedValue([
        { id: 'brand-a', label: 'Personal' },
        { id: 'brand-b', label: 'Podcast' },
      ]);

      await expect(
        service.createFromApprovedSheet({
          assetId: 'image-1',
          brandId: 'brand-a',
          handle: 'anna',
          label: 'Anna',
          organizationId: orgId,
          userId: 'user-1',
        }),
      ).rejects.toThrow(ValidationException);
      expect(prisma.persona.create).not.toHaveBeenCalled();
    });

    it('rejects a generic create whose handle collides with a shared character (#6009)', async () => {
      prisma.persona.findMany.mockResolvedValue([
        {
          availabilityMode: PersonaAvailabilityMode.ALL_BRANDS,
          availableBrandIds: [],
          brandId: 'brand-b',
        },
      ]);
      prisma.brand.findMany.mockResolvedValue([
        { id: 'brand-a', label: 'Personal' },
        { id: 'brand-b', label: 'Podcast' },
      ]);

      await expect(
        service.create({
          brandId: 'brand-a',
          handle: 'anna',
          label: 'Anna',
          organizationId: orgId,
          userId: 'user-1',
        }),
      ).rejects.toThrow(ValidationException);
      expect(prisma.$queryRaw).toHaveBeenCalled();
      expect(prisma.persona.create).not.toHaveBeenCalled();
    });

    it('rejects renaming a shared character onto a handle another brand already uses (#6009)', async () => {
      prisma.persona.findFirst.mockResolvedValue({
        availabilityMode: PersonaAvailabilityMode.SELECTED_BRANDS,
        availableBrandIds: ['brand-a', 'brand-b'],
        brandId: 'brand-a',
        organizationId: orgId,
      });
      prisma.persona.findMany.mockResolvedValue([
        {
          availabilityMode: PersonaAvailabilityMode.OWNING_BRAND,
          availableBrandIds: [],
          brandId: 'brand-b',
        },
      ]);
      prisma.brand.findMany.mockResolvedValue([
        { id: 'brand-a', label: 'Personal' },
        { id: 'brand-b', label: 'Podcast' },
      ]);
      const update = vi.fn();
      (prisma.persona as unknown as { update: typeof update }).update = update;

      await expect(
        service.patch('persona-1', {
          handle: 'Ben',
          organizationId: orgId,
        }),
      ).rejects.toThrow(ValidationException);
      expect(prisma.persona.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'persona-1', isDeleted: false, organizationId: orgId },
        }),
      );
      expect(prisma.persona.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            handle: 'ben',
            id: { not: 'persona-1' },
          }),
        }),
      );
      expect(update).not.toHaveBeenCalled();
    });

    it('checks a renamed character against the sharing saved just before the lock', async () => {
      const character = {
        availabilityMode: PersonaAvailabilityMode.OWNING_BRAND,
        availableBrandIds: [] as string[],
        brandId: 'brand-a',
        organizationId: orgId,
      };
      prisma.persona.findFirst.mockImplementation(async () => ({
        ...character,
      }));
      prisma.$queryRaw.mockImplementation(async () => {
        character.availabilityMode = PersonaAvailabilityMode.ALL_BRANDS;
        return [];
      });
      prisma.persona.findMany.mockResolvedValue([
        {
          availabilityMode: PersonaAvailabilityMode.OWNING_BRAND,
          availableBrandIds: [],
          brandId: 'brand-b',
          label: 'Ben',
        },
      ]);
      prisma.brand.findMany.mockResolvedValue([
        { id: 'brand-a', label: 'Personal' },
        { id: 'brand-b', label: 'Podcast' },
      ]);

      await expect(
        service.patch('persona-1', { handle: 'Ben', organizationId: orgId }),
      ).rejects.toThrow(ValidationException);
      expect(prisma.persona.update).not.toHaveBeenCalled();
    });

    it('refuses a handle change that carries no organization', async () => {
      const update = vi.fn();
      (prisma.persona as unknown as { update: typeof update }).update = update;

      await expect(
        service.patch('persona-1', { handle: 'Ben' }),
      ).rejects.toThrow(ValidationException);
      expect(prisma.persona.findFirst).not.toHaveBeenCalled();
      expect(update).not.toHaveBeenCalled();
    });

    it('answers not-found for a handle change on another organization character', async () => {
      prisma.persona.findFirst.mockResolvedValue(null);
      const update = vi.fn();
      (prisma.persona as unknown as { update: typeof update }).update = update;

      await expect(
        service.patch('persona-1', {
          handle: 'Ben',
          organizationId: orgId,
        }),
      ).rejects.toThrow(NotFoundException);
      expect(update).not.toHaveBeenCalled();
    });

    describe('updateAvailability', () => {
      it('refuses to share once the owning brand deletion won the lock', async () => {
        prisma.brand.findFirst.mockResolvedValue(null);
        prisma.brand.findMany.mockResolvedValue([{ id: 'brand-b' }]);

        await expect(
          service.updateAvailability({
            actorUserId: 'actor-1',
            brandId: 'brand-a',
            brandIds: ['brand-b'],
            mode: PersonaAvailabilityMode.SELECTED_BRANDS,
            organizationId: orgId,
            personaId: 'persona-1',
          }),
        ).rejects.toBeInstanceOf(NotFoundException);
        expect(prisma.persona.update).not.toHaveBeenCalled();
      });

      beforeEach(() => {
        prisma.persona.findFirst.mockResolvedValue(ownedPersona);
        prisma.member.findFirst.mockResolvedValue(adminMember);
        vi.spyOn(service, 'findOne').mockResolvedValue({
          id: 'persona-1',
        } as Awaited<ReturnType<PersonasService['findOne']>>);
      });

      it('shares with every brand and records the audit trail', async () => {
        prisma.brand.findMany.mockResolvedValue([
          { id: 'brand-a' },
          { id: 'brand-b' },
        ]);

        await service.updateAvailability({
          actorUserId: 'actor-1',
          brandId: 'brand-a',
          mode: PersonaAvailabilityMode.ALL_BRANDS,
          organizationId: orgId,
          personaId: 'persona-1',
        });

        expect(prisma.persona.update).toHaveBeenCalledWith({
          data: {
            availabilityMode: PersonaAvailabilityMode.ALL_BRANDS,
            availableBrandIds: [],
          },
          where: { id: 'persona-1', isDeleted: false, organizationId: 'org-1' },
        });
        expect(prisma.personaAvailabilityAudit.create).toHaveBeenCalledWith({
          data: {
            actorUserId: 'actor-1',
            newBrandIds: [],
            newMode: PersonaAvailabilityMode.ALL_BRANDS,
            organizationId: orgId,
            personaId: 'persona-1',
            previousBrandIds: [],
            previousMode: PersonaAvailabilityMode.OWNING_BRAND,
          },
        });
      });

      it('selected brands always include the owning brand', async () => {
        prisma.brand.findMany.mockResolvedValue([{ id: 'brand-b' }]);

        await service.updateAvailability({
          actorUserId: 'actor-1',
          brandId: 'brand-a',
          brandIds: ['brand-b'],
          mode: PersonaAvailabilityMode.SELECTED_BRANDS,
          organizationId: orgId,
          personaId: 'persona-1',
        });

        expect(prisma.persona.update).toHaveBeenCalledWith(
          expect.objectContaining({
            data: {
              availabilityMode: PersonaAvailabilityMode.SELECTED_BRANDS,
              availableBrandIds: ['brand-a', 'brand-b'],
            },
          }),
        );
      });

      it('restricting back to the owning brand clears the brand list', async () => {
        prisma.persona.findFirst.mockResolvedValue({
          ...ownedPersona,
          availabilityMode: PersonaAvailabilityMode.SELECTED_BRANDS,
          availableBrandIds: ['brand-a', 'brand-b'],
        });

        await service.updateAvailability({
          actorUserId: 'actor-1',
          brandId: 'brand-a',
          mode: PersonaAvailabilityMode.OWNING_BRAND,
          organizationId: orgId,
          personaId: 'persona-1',
        });

        expect(prisma.persona.update).toHaveBeenCalledWith(
          expect.objectContaining({
            data: {
              availabilityMode: PersonaAvailabilityMode.OWNING_BRAND,
              availableBrandIds: [],
            },
          }),
        );
        expect(prisma.personaAvailabilityAudit.create).toHaveBeenCalledWith({
          data: expect.objectContaining({
            previousBrandIds: ['brand-a', 'brand-b'],
            previousMode: PersonaAvailabilityMode.SELECTED_BRANDS,
          }),
        });
      });

      it('rejects a brand outside the organization', async () => {
        prisma.brand.findMany.mockResolvedValue([]);

        await expect(
          service.updateAvailability({
            actorUserId: 'actor-1',
            brandId: 'brand-a',
            brandIds: ['foreign-brand'],
            mode: PersonaAvailabilityMode.SELECTED_BRANDS,
            organizationId: orgId,
            personaId: 'persona-1',
          }),
        ).rejects.toBeInstanceOf(ValidationException);
        expect(prisma.persona.update).not.toHaveBeenCalled();
      });

      it('rejects selected brands without any brand', async () => {
        await expect(
          service.updateAvailability({
            actorUserId: 'actor-1',
            brandId: 'brand-a',
            brandIds: [],
            mode: PersonaAvailabilityMode.SELECTED_BRANDS,
            organizationId: orgId,
            personaId: 'persona-1',
          }),
        ).rejects.toBeInstanceOf(ValidationException);
      });

      it('rejects a handle collision and names the handle', async () => {
        prisma.persona.findMany.mockResolvedValue([
          {
            availabilityMode: PersonaAvailabilityMode.OWNING_BRAND,
            availableBrandIds: [],
            brandId: 'brand-b',
          },
        ]);
        prisma.brand.findMany.mockResolvedValue([
          { id: 'brand-a', label: 'Personal' },
          { id: 'brand-b', label: 'Podcast' },
        ]);

        await expect(
          service.updateAvailability({
            actorUserId: 'actor-1',
            brandId: 'brand-a',
            mode: PersonaAvailabilityMode.ALL_BRANDS,
            organizationId: orgId,
            personaId: 'persona-1',
          }),
        ).rejects.toThrow(ValidationException);
        expect(prisma.persona.update).not.toHaveBeenCalled();
        await service
          .updateAvailability({
            actorUserId: 'actor-1',
            brandId: 'brand-a',
            mode: PersonaAvailabilityMode.ALL_BRANDS,
            organizationId: orgId,
            personaId: 'persona-1',
          })
          .catch((error: ValidationException) => {
            expect(JSON.stringify(error.getResponse())).toContain('@anna');
            expect(JSON.stringify(error.getResponse())).toContain('Podcast');
          });
      });

      it('refuses a member who is not an organization owner or admin', async () => {
        prisma.member.findFirst.mockResolvedValue({ role: { key: 'creator' } });

        await expect(
          service.updateAvailability({
            actorUserId: 'actor-1',
            brandId: 'brand-a',
            mode: PersonaAvailabilityMode.ALL_BRANDS,
            organizationId: orgId,
            personaId: 'persona-1',
          }),
        ).rejects.toBeInstanceOf(ForbiddenException);
        expect(prisma.persona.update).not.toHaveBeenCalled();
      });

      it('caps an owner-issued API key without the admin scope', async () => {
        await expect(
          service.updateAvailability({
            actorUserId: 'actor-1',
            apiKeyContext: { isApiKey: true, scopes: ['read'] },
            brandId: 'brand-a',
            mode: PersonaAvailabilityMode.ALL_BRANDS,
            organizationId: orgId,
            personaId: 'persona-1',
          }),
        ).rejects.toBeInstanceOf(ForbiddenException);
        expect(prisma.persona.update).not.toHaveBeenCalled();
      });

      it('lets an owner-issued API key with the admin scope share', async () => {
        prisma.brand.findMany.mockResolvedValue([{ id: 'brand-a' }]);

        await service.updateAvailability({
          actorUserId: 'actor-1',
          apiKeyContext: { isApiKey: true, scopes: ['admin'] },
          brandId: 'brand-a',
          mode: PersonaAvailabilityMode.ALL_BRANDS,
          organizationId: orgId,
          personaId: 'persona-1',
        });

        expect(prisma.persona.update).toHaveBeenCalled();
      });

      it('answers not-found for a character the active brand cannot see', async () => {
        await expect(
          service.updateAvailability({
            actorUserId: 'actor-1',
            brandId: 'brand-c',
            mode: PersonaAvailabilityMode.ALL_BRANDS,
            organizationId: orgId,
            personaId: 'persona-1',
          }),
        ).rejects.toBeInstanceOf(NotFoundException);
        expect(prisma.member.findFirst).not.toHaveBeenCalled();
      });

      it('answers not-found for a character in another organization', async () => {
        prisma.persona.findFirst.mockResolvedValue(null);

        await expect(
          service.updateAvailability({
            actorUserId: 'actor-1',
            brandId: 'brand-a',
            mode: PersonaAvailabilityMode.ALL_BRANDS,
            organizationId: 'other-org',
            personaId: 'persona-1',
          }),
        ).rejects.toBeInstanceOf(NotFoundException);
        expect(prisma.persona.findFirst).toHaveBeenCalledWith({
          where: expect.objectContaining({
            isDeleted: false,
            organizationId: 'other-org',
          }),
        });
      });
    });

    it('serializes concurrent sharing so two same-handle characters cannot both reach a brand', async () => {
      const store = new Map<string, Record<string, unknown>>([
        [
          'persona-x',
          {
            availabilityMode: PersonaAvailabilityMode.OWNING_BRAND,
            availableBrandIds: [],
            brandId: 'brand-a',
            handle: 'anna',
            id: 'persona-x',
            organizationId: orgId,
          },
        ],
        [
          'persona-y',
          {
            availabilityMode: PersonaAvailabilityMode.OWNING_BRAND,
            availableBrandIds: [],
            brandId: 'brand-b',
            handle: 'anna',
            id: 'persona-y',
            organizationId: orgId,
          },
        ],
      ]);
      let tail: Promise<unknown> = Promise.resolve();
      // Models the per-organization advisory lock: transactions run one at a time.
      prisma.$transaction.mockImplementation(
        (callback: (tx: typeof prisma) => Promise<unknown>) => {
          const run = tail.then(async () => {
            await Promise.resolve();
            return callback(prisma);
          });
          tail = run.catch(() => undefined);
          return run;
        },
      );
      prisma.persona.findFirst.mockImplementation(
        async ({ where }: { where: { id: string } }) =>
          store.get(where.id) ?? null,
      );
      prisma.persona.findMany.mockImplementation(
        async ({ where }: { where: { handle: string; id: { not: string } } }) =>
          [...store.values()].filter(
            (row) => row.handle === where.handle && row.id !== where.id.not,
          ),
      );
      prisma.persona.update.mockImplementation(
        async ({
          data,
          where,
        }: {
          data: Record<string, unknown>;
          where: { id: string };
        }) => {
          store.set(where.id, { ...store.get(where.id), ...data });
        },
      );
      const orgBrands = [
        { id: 'brand-a', label: 'A' },
        { id: 'brand-b', label: 'B' },
        { id: 'brand-c', label: 'C' },
      ];
      prisma.brand.findMany.mockImplementation(
        async ({ where }: { where: { id?: { in: string[] } } }) =>
          where.id
            ? orgBrands.filter((brand) => where.id?.in.includes(brand.id))
            : orgBrands,
      );
      prisma.member.findFirst.mockResolvedValue(adminMember);
      vi.spyOn(service, 'findOne').mockResolvedValue({
        id: 'x',
      } as Awaited<ReturnType<PersonasService['findOne']>>);

      const results = await Promise.allSettled([
        service.updateAvailability({
          actorUserId: 'actor-1',
          brandId: 'brand-a',
          brandIds: ['brand-c'],
          mode: PersonaAvailabilityMode.SELECTED_BRANDS,
          organizationId: orgId,
          personaId: 'persona-x',
        }),
        service.updateAvailability({
          actorUserId: 'actor-1',
          brandId: 'brand-b',
          brandIds: ['brand-c'],
          mode: PersonaAvailabilityMode.SELECTED_BRANDS,
          organizationId: orgId,
          personaId: 'persona-y',
        }),
      ]);

      expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
      expect(results.filter((r) => r.status === 'rejected')).toHaveLength(1);
      const shared = [...store.values()].filter(
        (row) =>
          row.availabilityMode === PersonaAvailabilityMode.SELECTED_BRANDS,
      );
      expect(shared).toHaveLength(1);
    });

    describe('for a member with some brands', () => {
      const asMember = <T>(work: () => Promise<T>) =>
        runWithBrandLimit(['brand-b'], work, orgId);
      /** A query run under the limit finds nothing of brand A. */
      const unlessLimited = (row: Record<string, unknown>) => async () =>
        getBrandLimit() ? [] : [row];
      const hidden = {
        availabilityMode: PersonaAvailabilityMode.ALL_BRANDS,
        availableBrandIds: [],
        avatarIngredientId: 'img-1',
        brandId: 'brand-a',
        id: 'persona-1',
        ingredients: [],
        label: 'Anna',
      };

      it('says a handle is taken without naming the brand or the holder', async () => {
        prisma.persona.findMany.mockImplementation(unlessLimited(hidden));
        prisma.brand.findMany.mockImplementation(
          unlessLimited({ id: 'brand-b', label: 'Podcast' }),
        );

        const failure = await asMember(() =>
          service.assertNoHandleCollision({
            availability: {
              availabilityMode: PersonaAvailabilityMode.OWNING_BRAND,
              availableBrandIds: [],
            },
            handle: 'anna',
            organizationId: orgId,
            owningBrandId: 'brand-b',
          }),
        ).catch((error: unknown) => error);

        expect((failure as ValidationException).getResponse()).toMatchObject({
          detail: 'The handle @anna is already taken',
        });
      });

      it('lets the request use the pictures the check allowed', async () => {
        prisma.persona.findMany.mockImplementation(unlessLimited(hidden));
        prisma.libraryElementReference.findMany.mockResolvedValue([
          { ingredientId: 'img-2' },
        ]);

        const admitted = await asMember(async () => {
          await service.resolveCharacterReferences({
            brandId: 'brand-b',
            ingredientIds: ['img-1', 'img-2', 'img-3'],
            organizationId: orgId,
            path: 'image',
          });
          return getFullBrandLimit()?.admittedImageIds;
        });

        expect(admitted).toEqual(new Set(['img-1', 'img-2']));
      });
    });

    describe('resolveCharacterReferences', () => {
      const avatarRow = (overrides: Record<string, unknown>) => ({
        availabilityMode: PersonaAvailabilityMode.OWNING_BRAND,
        availableBrandIds: [],
        avatarIngredientId: 'img-1',
        brandId: 'brand-a',
        id: 'persona-1',
        ingredients: [],
        ...overrides,
      });
      const outputRow = (overrides: Record<string, unknown>) =>
        avatarRow({
          avatarIngredientId: 'avatar-x',
          ingredients: [{ id: 'video-1' }],
          ...overrides,
        });
      const admit = (
        ingredientIds: string[],
        brandId: string | null = 'brand-b',
      ) =>
        service.resolveCharacterReferences({
          brandId,
          ingredientIds,
          organizationId: orgId,
          path: 'video',
        });

      it('admits a picture of a Library element without linking a character', async () => {
        prisma.libraryElementReference.findMany.mockResolvedValue([
          { ingredientId: 'img-2' },
        ]);

        const admission = await admit(['img-2', 'img-3']);

        expect(admission.availableAvatarIds).toEqual(new Set(['img-2']));
        expect(admission.personaId).toBeNull();
      });

      it('admits no picture of an element for a key limited to some brands', async () => {
        prisma.libraryElementReference.findMany.mockResolvedValue([
          { ingredientId: 'img-2' },
        ]);

        const admission = await runWithBrandLimit(['brand-a', 'brand-b'], () =>
          admit(['img-2']),
        );

        expect(admission.availableAvatarIds).toEqual(new Set());
      });

      it('returns no character for ordinary references with one indexed query', async () => {
        prisma.persona.findMany.mockResolvedValue([]);

        const admission = await admit(['asset-1']);

        expect(admission.availableAvatarIds).toEqual(new Set());
        expect(admission.personaId).toBeNull();
        expect(prisma.persona.findMany).toHaveBeenCalledTimes(1);
        expect(prisma.persona.findMany).toHaveBeenCalledWith(
          expect.objectContaining({
            where: expect.objectContaining({
              OR: [
                { avatarIngredientId: { in: ['asset-1'] } },
                {
                  references: {
                    some: { ingredientId: { in: ['asset-1'] } },
                  },
                },
                { ingredients: { some: { id: { in: ['asset-1'] } } } },
              ],
              isDeleted: false,
              organizationId: orgId,
            }),
          }),
        );
      });

      it('skips the query when there is nothing to admit', async () => {
        await expect(admit([])).resolves.toMatchObject({ personaId: null });
        expect(prisma.persona.findMany).not.toHaveBeenCalled();
      });

      it('allows a shared character reference and links its character', async () => {
        prisma.persona.findMany.mockResolvedValue([
          avatarRow({ availabilityMode: PersonaAvailabilityMode.ALL_BRANDS }),
        ]);

        const admission = await admit(['img-1']);

        expect(admission.availableAvatarIds).toEqual(new Set(['img-1']));
        expect(admission.personaId).toBe('persona-1');
      });

      it('admits any reference of a character, not only the primary', async () => {
        prisma.persona.findMany.mockResolvedValue([
          avatarRow({
            availabilityMode: PersonaAvailabilityMode.ALL_BRANDS,
            references: [{ ingredientId: 'img-3', position: 2 }],
          }),
        ]);

        const admission = await admit(['img-3', 'asset-1']);

        expect(admission.availableAvatarIds).toEqual(new Set(['img-3']));
        expect(admission.personaIdByAssetId.get('img-3')).toBe('persona-1');
        expect(admission.personaIdByAssetId.has('asset-1')).toBe(false);
      });

      it('refuses a secondary reference of a character the brand lost', async () => {
        prisma.persona.findMany.mockResolvedValue([
          avatarRow({
            availabilityMode: PersonaAvailabilityMode.SELECTED_BRANDS,
            availableBrandIds: ['brand-a'],
            references: [{ ingredientId: 'img-3', position: 1 }],
          }),
        ]);

        await expect(admit(['img-3'])).rejects.toBeInstanceOf(
          NotFoundException,
        );
      });

      it('rejects a character reference once the brand lost access and logs it', async () => {
        prisma.persona.findMany.mockResolvedValue([
          avatarRow({
            availabilityMode: PersonaAvailabilityMode.SELECTED_BRANDS,
            availableBrandIds: ['brand-a'],
          }),
        ]);

        await expect(admit(['img-1'])).rejects.toBeInstanceOf(
          NotFoundException,
        );
        expect(logger.warn).toHaveBeenCalledWith(
          'Character reference refused',
          expect.objectContaining({
            assetId: 'img-1',
            brandId: 'brand-b',
            path: 'video',
            personaIds: ['persona-1'],
          }),
        );
      });

      it('refuses when there is no active brand', async () => {
        prisma.persona.findMany.mockResolvedValue([
          avatarRow({ availabilityMode: PersonaAvailabilityMode.ALL_BRANDS }),
        ]);

        await expect(admit(['img-1'], null)).rejects.toBeInstanceOf(
          NotFoundException,
        );
      });

      it('refuses an output linked to a character the brand lost', async () => {
        prisma.persona.findMany.mockResolvedValue([outputRow({})]);

        await expect(admit(['video-1'])).rejects.toBeInstanceOf(
          NotFoundException,
        );
      });

      it('links an output of a character the brand can still use', async () => {
        prisma.persona.findMany.mockResolvedValue([
          outputRow({ availabilityMode: PersonaAvailabilityMode.ALL_BRANDS }),
        ]);

        const admission = await admit(['video-1']);

        expect(admission.personaId).toBe('persona-1');
        expect(admission.personaIdByAssetId.get('video-1')).toBe('persona-1');
        expect(admission.availableAvatarIds.size).toBe(0);
      });

      it('ignores outputs linked to a character with no owning brand', async () => {
        prisma.persona.findMany.mockResolvedValue([
          outputRow({ brandId: null }),
        ]);

        await expect(admit(['video-1'])).resolves.toMatchObject({
          personaId: null,
        });
      });
    });

    describe('character handles fail closed', () => {
      it('resolves nothing without an active brand', async () => {
        await expect(
          service.resolveCharacterHandles({
            brandId: null,
            handles: ['anna'],
            organizationId: orgId,
          }),
        ).resolves.toEqual({
          characters: [],
          resolvedIngredientIds: [],
          unresolvedHandles: ['anna'],
        });
        expect(prisma.persona.findMany).not.toHaveBeenCalled();
      });

      it('logs a refused handle with its path and brand', async () => {
        prisma.persona.findMany.mockResolvedValue([]);

        await service.resolveCharacterHandles({
          brandId: 'brand-b',
          handles: ['anna'],
          organizationId: orgId,
          path: 'video-clip-chain',
        });

        expect(logger.warn).toHaveBeenCalledWith(
          'Character handle refused',
          expect.objectContaining({
            brandId: 'brand-b',
            handles: ['anna'],
            path: 'video-clip-chain',
          }),
        );
      });
    });

    describe('characters granted by another organization (#6037)', () => {
      const grantedRow = (overrides: Record<string, unknown> = {}) => ({
        availabilityMode: PersonaAvailabilityMode.ALL_BRANDS,
        availableBrandIds: [] as string[],
        ownerOrganizationId: 'org-owner',
        persona: {
          avatarIngredientId: 'avatar-g',
          id: 'persona-g',
          ingredients: [] as Array<{ id: string }>,
        },
        ...overrides,
      });
      const admit = (ids: string[]) =>
        service.resolveCharacterReferences({
          brandId: 'brand-b',
          ingredientIds: ids,
          organizationId: orgId,
          path: 'image',
        });

      it('admits a granted character reference and names its owning organization', async () => {
        grantReads.findReferenceGrants.mockResolvedValue([grantedRow()]);

        const admission = await admit(['avatar-g']);

        expect(admission.personaId).toBe('persona-g');
        expect(admission.availableAvatarIds).toEqual(new Set(['avatar-g']));
        expect(admission.grantedAvatarOwners.get('avatar-g')).toBe('org-owner');
        expect(grantReads.findReferenceGrants).toHaveBeenCalledWith({
          ingredientIds: ['avatar-g'],
          organizationId: orgId,
        });
      });

      it('maps every granted reference to its owning organization, not only the primary', async () => {
        grantReads.findReferenceGrants.mockResolvedValue([
          grantedRow({
            persona: {
              avatarIngredientId: 'avatar-g',
              id: 'persona-g',
              ingredients: [],
              references: [
                { ingredientId: 'avatar-g', position: 0 },
                { ingredientId: 'side-g', position: 1 },
              ],
            },
          }),
        ]);

        const admission = await admit(['side-g']);

        expect(admission.availableAvatarIds).toEqual(new Set(['side-g']));
        expect(admission.grantedAvatarOwners.get('side-g')).toBe('org-owner');
        expect(admission.personaId).toBe('persona-g');
      });

      it('refuses a granted character the receiving brand was not granted', async () => {
        grantReads.findReferenceGrants.mockResolvedValue([
          grantedRow({
            availabilityMode: PersonaAvailabilityMode.SELECTED_BRANDS,
            availableBrandIds: ['brand-other'],
          }),
        ]);

        await expect(admit(['avatar-g'])).rejects.toBeInstanceOf(
          NotFoundException,
        );
      });

      it('treats a missing grant like any other unlinked asset', async () => {
        grantReads.findReferenceGrants.mockResolvedValue([]);

        const admission = await admit(['avatar-g', 'old-output']);

        expect(admission.personaId).toBeNull();
        expect(admission.grantedAvatarOwners.size).toBe(0);
      });

      it('refuses an output linked to a character whose grant was revoked', async () => {
        grantReads.findReferenceGrants.mockResolvedValue([]);
        grantReads.findLinkedOutputs.mockResolvedValue([
          { id: 'old-output', personaId: 'persona-revoked' },
        ]);

        await expect(admit(['old-output'])).rejects.toBeInstanceOf(
          NotFoundException,
        );
      });

      it('admits a linked output whose character is currently available', async () => {
        grantReads.findReferenceGrants.mockResolvedValue([
          grantedRow({
            persona: {
              avatarIngredientId: 'avatar-g',
              id: 'persona-g',
              ingredients: [{ id: 'out-1' }],
            },
          }),
        ]);
        grantReads.findLinkedOutputs.mockResolvedValue([
          { id: 'out-1', personaId: 'persona-g' },
        ]);

        const admission = await admit(['out-1']);

        expect(admission.personaIdByAssetId.get('out-1')).toBe('persona-g');
      });

      it('links an output of a granted character the brand can use', async () => {
        grantReads.findReferenceGrants.mockResolvedValue([
          grantedRow({
            persona: {
              avatarIngredientId: 'avatar-g',
              id: 'persona-g',
              ingredients: [{ id: 'out-1' }],
            },
          }),
        ]);

        const admission = await admit(['out-1']);

        expect(admission.personaIdByAssetId.get('out-1')).toBe('persona-g');
        expect(admission.availableAvatarIds.size).toBe(0);
      });

      it('resolves a granted handle to its reference image', async () => {
        prisma.persona.findMany.mockResolvedValue([]);
        grantReads.findHandleGrants.mockResolvedValue([
          {
            persona: {
              avatarIngredientId: 'avatar-g',
              handle: 'Anna',
              id: 'persona-g',
            },
          },
        ]);

        await expect(
          service.resolveCharacterHandles({
            brandId: 'brand-b',
            handles: ['anna'],
            organizationId: orgId,
          }),
        ).resolves.toEqual({
          characters: [{ handle: 'anna', ingredientIds: ['avatar-g'] }],
          resolvedIngredientIds: ['avatar-g'],
          unresolvedHandles: [],
        });
      });

      it('lists granted characters in mentions with the granting organization', async () => {
        prisma.persona.findMany.mockResolvedValue([]);
        grantReads.listForBrand.mockResolvedValue([
          {
            ownerOrganization: { label: 'Vincent' },
            persona: {
              avatarIngredientId: 'avatar-g',
              handle: 'anna',
              id: 'persona-g',
              label: 'Anna',
              references: [
                {
                  ingredient: { isDeleted: false },
                  ingredientId: 'side-g',
                  position: 1,
                },
                {
                  ingredient: { isDeleted: false },
                  ingredientId: 'avatar-g',
                  position: 0,
                },
              ],
            },
          },
        ]);

        const mentions = await service.listCharacterMentions({
          brandId: 'brand-b',
          organizationId: orgId,
        });

        expect(mentions).toEqual([
          expect.objectContaining({
            avatarIngredientId: 'avatar-g',
            grantedByOrganizationName: 'Vincent',
            handle: 'anna',
            hasReferenceImage: true,
            isGranted: true,
            referenceIngredientIds: ['avatar-g', 'side-g'],
          }),
        ]);
      });

      it('resolves a granted character for the Library filter only through its grant', async () => {
        prisma.persona.findFirst.mockResolvedValue(null);
        grantReads.findForBrand.mockResolvedValue({ id: 'persona-g' });

        await expect(
          service.findAvailableToBrand({
            brandId: 'brand-b',
            organizationId: orgId,
            personaId: 'persona-g',
          }),
        ).resolves.toMatchObject({ id: 'persona-g' });

        grantReads.findForBrand.mockResolvedValue(null);
        await expect(
          service.findAvailableToBrand({
            brandId: 'brand-b',
            organizationId: orgId,
            personaId: 'persona-g',
          }),
        ).resolves.toBeNull();
      });

      it('rejects a handle that collides with a library element in the same brand', async () => {
        prisma.persona.findMany.mockResolvedValue([]);
        const element = {
          availabilityMode: PersonaAvailabilityMode.OWNING_BRAND,
          availableBrandIds: [],
          brandId: 'brand-b',
          label: 'Paris loft',
        };
        prisma.libraryElement.findMany.mockImplementation(
          async ({ select }: { select: Record<string, boolean> }) => [
            Object.fromEntries(
              Object.entries(element).filter(([column]) => select[column]),
            ),
          ],
        );
        prisma.brand.findMany.mockResolvedValue([
          { id: 'brand-b', label: 'Podcast' },
        ]);

        const failure = await service
          .assertNoHandleCollision({
            availability: {
              availabilityMode: PersonaAvailabilityMode.OWNING_BRAND,
              availableBrandIds: [],
              brandId: 'brand-b',
            },
            handle: 'paris-loft',
            organizationId: orgId,
            owningBrandId: 'brand-b',
          })
          .catch((error: unknown) => error);

        expect(failure).toBeInstanceOf(ValidationException);
        expect((failure as ValidationException).getResponse()).toMatchObject({
          detail: expect.stringContaining(
            'already exists in Podcast: "Paris loft"',
          ),
        });
      });

      it('lets an element keep its own handle when it is excluded', async () => {
        prisma.persona.findMany.mockResolvedValue([]);
        prisma.libraryElement.findMany.mockImplementation(
          async (args: { where: { id?: { not: string } } }) =>
            args.where.id?.not === 'el-1'
              ? []
              : [
                  {
                    availabilityMode: PersonaAvailabilityMode.OWNING_BRAND,
                    availableBrandIds: [],
                    brandId: 'brand-b',
                  },
                ],
        );

        await expect(
          service.assertNoHandleCollision({
            availability: {
              availabilityMode: PersonaAvailabilityMode.OWNING_BRAND,
              availableBrandIds: [],
              brandId: 'brand-b',
            },
            excludeElementId: 'el-1',
            handle: 'paris-loft',
            organizationId: orgId,
            owningBrandId: 'brand-b',
          }),
        ).resolves.toBeUndefined();
      });

      it('rejects a handle that collides with a character granted into the target brand', async () => {
        prisma.persona.findMany.mockResolvedValue([]);
        prisma.personaGrant.findMany.mockResolvedValue([
          {
            availabilityMode: PersonaAvailabilityMode.ALL_BRANDS,
            availableBrandIds: [],
            persona: { label: 'Anna from the agency' },
          },
        ]);
        prisma.brand.findMany.mockResolvedValue([
          { id: 'brand-b', label: 'Podcast' },
        ]);

        const failure = await service
          .assertNoHandleCollision({
            availability: {
              availabilityMode: PersonaAvailabilityMode.OWNING_BRAND,
              availableBrandIds: [],
              brandId: 'brand-b',
            },
            handle: 'anna',
            organizationId: orgId,
            owningBrandId: 'brand-b',
          })
          .catch((error: unknown) => error);

        expect(failure).toBeInstanceOf(ValidationException);
        expect((failure as ValidationException).getResponse()).toMatchObject({
          detail: expect.stringContaining('"Anna from the agency"'),
        });
      });
    });

    it('includes the shared summary in mention results', async () => {
      prisma.brand.count.mockResolvedValue(3);
      prisma.persona.findMany.mockResolvedValue([
        {
          availabilityMode: PersonaAvailabilityMode.ALL_BRANDS,
          availableBrandIds: [],
          avatarIngredientId: 'img-1',
          brand: { label: 'Podcast' },
          brandId: 'brand-b',
          handle: 'anna',
          id: 'p1',
          label: 'Anna',
        },
        {
          availabilityMode: PersonaAvailabilityMode.OWNING_BRAND,
          availableBrandIds: [],
          avatarIngredientId: null,
          brand: { label: 'Personal' },
          brandId: 'brand-a',
          handle: 'ben',
          id: 'p2',
          label: 'Ben',
        },
      ]);

      const mentions = await service.listCharacterMentions({
        brandId: 'brand-a',
        organizationId: orgId,
      });

      expect(mentions[0]).toMatchObject({
        availabilityMode: PersonaAvailabilityMode.ALL_BRANDS,
        availableBrandCount: 3,
        // No reference rows yet: the avatar is the only reference.
        avatarIngredientId: 'img-1',
        hasReferenceImage: true,
        isShared: true,
        owningBrandName: 'Podcast',
        referenceIngredientIds: ['img-1'],
      });
      expect(mentions[1]).toMatchObject({
        availableBrandCount: 1,
        avatarIngredientId: null,
        hasReferenceImage: false,
        isShared: false,
        referenceIngredientIds: [],
      });
    });

    it('lists every live reference of a mention, primary first', async () => {
      prisma.persona.findMany.mockResolvedValue([
        {
          availabilityMode: PersonaAvailabilityMode.OWNING_BRAND,
          availableBrandIds: [],
          avatarIngredientId: 'img-1',
          brand: { label: 'Personal' },
          brandId: 'brand-a',
          handle: 'anna',
          id: 'p1',
          label: 'Anna',
          references: [
            {
              ingredient: { isDeleted: false },
              ingredientId: 'img-3',
              position: 2,
            },
            {
              ingredient: { isDeleted: true },
              ingredientId: 'img-2',
              position: 1,
            },
            {
              ingredient: { isDeleted: false },
              ingredientId: 'img-1',
              position: 0,
            },
          ],
        },
      ]);

      const [mention] = await service.listCharacterMentions({
        brandId: 'brand-a',
        organizationId: orgId,
      });

      expect(mention).toMatchObject({
        avatarIngredientId: 'img-1',
        hasReferenceImage: true,
        referenceIngredientIds: ['img-1', 'img-3'],
      });
    });

    it('finds a character only for brands it is available to', async () => {
      prisma.persona.findFirst.mockResolvedValue({
        ...ownedPersona,
        availabilityMode: PersonaAvailabilityMode.SELECTED_BRANDS,
        availableBrandIds: ['brand-a', 'brand-b'],
      });

      await expect(
        service.findAvailableToBrand({
          brandId: 'brand-b',
          organizationId: orgId,
          personaId: 'persona-1',
        }),
      ).resolves.toMatchObject({ id: 'persona-1' });
      await expect(
        service.findAvailableToBrand({
          brandId: 'brand-c',
          organizationId: orgId,
          personaId: 'persona-1',
        }),
      ).resolves.toBeNull();
    });

    it('summarizes brand counts for shared characters', async () => {
      prisma.brand.count.mockResolvedValue(4);
      prisma.brand.findMany.mockResolvedValue([
        { id: ownedPersona.brandId, label: 'Podcast' },
      ]);

      const docs = await service.withAvailabilitySummary(
        [
          {
            ...ownedPersona,
            availabilityMode: PersonaAvailabilityMode.ALL_BRANDS,
          },
          {
            ...ownedPersona,
            availabilityMode: PersonaAvailabilityMode.SELECTED_BRANDS,
            availableBrandIds: ['brand-a', 'brand-b'],
            brand: { label: 'Personal' },
          },
          ownedPersona,
        ] as unknown as Parameters<
          PersonasService['withAvailabilitySummary']
        >[0],
        orgId,
      );

      expect(
        docs.map((doc) => [doc.isShared, doc.availableBrandCount]),
      ).toEqual([
        [true, 4],
        [true, 2],
        [false, 1],
      ]);
      expect(docs.map((doc) => doc.owningBrandName)).toEqual([
        'Podcast',
        'Personal',
        'Podcast',
      ]);
      expect(prisma.brand.count).toHaveBeenCalledTimes(1);
    });
  });

  it('applies the list search to granted characters too', async () => {
    const grants = ['Ben', 'Anna'].map((label) => ({
      availabilityMode: PersonaAvailabilityMode.ALL_BRANDS,
      availableBrandIds: [],
      ownerOrganization: { label: 'Studio' },
      persona: { id: label, label },
    }));
    grantReads.listForBrand.mockImplementation(
      async ({ search }: { search?: string }) =>
        grants.filter(({ persona }) => !search || persona.label === search),
    );

    const page = await service.findAll(
      {
        grantedSearch: 'Ben',
        grantedToBrandId: 'brand-a',
        where: { organizationId: testId('org') },
      },
      { page: 1, pagination: false },
    );

    expect(page.docs.map((doc) => doc.label)).toEqual(['Ben']);
  });
});
