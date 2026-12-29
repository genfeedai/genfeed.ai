import {
  type LibraryElementActor,
  LibraryElementsService,
} from '@api/collections/library-elements/services/library-elements.service';
import type { PersonaGrantReadService } from '@api/collections/personas/services/persona-grant-read.service';
import { PersonasService } from '@api/collections/personas/services/personas.service';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import { ValidationException } from '@api/exceptions/validation.exception';
import {
  LibraryElementType,
  PersonaAvailabilityMode,
} from '@genfeedai/contracts';
import { createMockLogger } from '@libs/logger/logger.mock';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { ForbiddenException } from '@nestjs/common';

const ORGANIZATION = 'org-1';
const ELEMENT_ID = 'element-1';

const ELEMENT = {
  availabilityMode: PersonaAvailabilityMode.OWNING_BRAND,
  availableBrandIds: [] as string[],
  brand: { label: 'Studio' },
  brandId: 'brand-a',
  createdAt: new Date('2026-01-01T00:00:00.000Z'),
  description: 'Bright loft',
  handle: 'paris-loft',
  id: ELEMENT_ID,
  isDeleted: false,
  label: 'Paris loft',
  organizationId: ORGANIZATION,
  references: [],
  type: LibraryElementType.LOCATION,
  updatedAt: new Date('2026-01-01T00:00:00.000Z'),
};

type ElementState = typeof ELEMENT;

describe('LibraryElementsService.update (#7374)', () => {
  /** The stored row. Reads and writes below go through it. */
  let row: ElementState | null;
  /** What another request commits before this one gets the handle lock. */
  let commitBeforeLock: () => void;
  let brandBHolder: Pick<
    ElementState,
    'availabilityMode' | 'availableBrandIds' | 'brandId' | 'handle' | 'label'
  >;
  let memberRole: string;
  let service: LibraryElementsService;

  const actor: LibraryElementActor = {
    brandId: 'brand-a',
    organizationId: ORGANIZATION,
    userId: 'user-1',
  };

  beforeEach(() => {
    row = { ...ELEMENT };
    commitBeforeLock = () => undefined;
    memberRole = 'owner';
    brandBHolder = {
      availabilityMode: PersonaAvailabilityMode.OWNING_BRAND,
      availableBrandIds: [],
      brandId: 'brand-b',
      handle: 'neon-set',
      label: 'Neon set',
    };
    const prisma = {
      $queryRaw: vi.fn(async () => {
        commitBeforeLock();
        return [];
      }),
      $transaction: vi.fn(
        async (work: (tx: unknown) => Promise<unknown>): Promise<unknown> =>
          work(prisma),
      ),
      brand: {
        findFirst: vi.fn(async () => ({ id: 'brand-a' })),
        findMany: vi.fn(async () => [
          { id: 'brand-a', label: 'Studio' },
          { id: 'brand-b', label: 'Podcast' },
        ]),
      },
      libraryElement: {
        findFirst: vi.fn(async () => (row ? { ...row } : null)),
        findMany: vi.fn(async ({ where }: { where: { handle: string } }) =>
          where.handle === brandBHolder.handle ? [brandBHolder] : [],
        ),
        updateMany: vi.fn(async ({ data }: { data: Partial<ElementState> }) => {
          if (!row) {
            return { count: 0 };
          }
          row = { ...row, ...data };
          return { count: 1 };
        }),
      },
      member: {
        findFirst: vi.fn(async () => ({ role: { key: memberRole } })),
      },
      persona: { findMany: vi.fn(async () => []) },
      personaGrant: { findMany: vi.fn(async () => []) },
    };
    const prismaService = asPrismaService(prisma);
    service = new LibraryElementsService(
      prismaService,
      new PersonasService(
        prismaService,
        createMockLogger(),
        {} as PersonaGrantReadService,
      ),
      {} as PersonaGrantReadService,
    );
  });

  it('clears the description when it is null', async () => {
    const updated = await service.update(actor, ELEMENT_ID, {
      description: null,
    });

    expect(updated.description).toBeNull();
    expect(updated.label).toBe('Paris loft');
  });

  it('checks a new handle against the sharing saved just before the lock', async () => {
    commitBeforeLock = () => {
      row = {
        ...ELEMENT,
        availabilityMode: PersonaAvailabilityMode.ALL_BRANDS,
      };
    };

    const failure = await service
      .update(actor, ELEMENT_ID, { handle: 'neon-set' })
      .catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(ValidationException);
    expect(
      JSON.stringify((failure as ValidationException).getResponse()),
    ).toContain('Neon set');
    expect(row?.handle).toBe('paris-loft');
  });

  it('checks new sharing against the handle saved just before the lock', async () => {
    commitBeforeLock = () => {
      row = { ...ELEMENT, handle: 'neon-set' };
    };

    await expect(
      service.update(actor, ELEMENT_ID, {
        availability: { mode: PersonaAvailabilityMode.ALL_BRANDS },
      }),
    ).rejects.toBeInstanceOf(ValidationException);
    expect(row?.availabilityMode).toBe(PersonaAvailabilityMode.OWNING_BRAND);
  });

  it('refuses a member once the element was shared just before the lock', async () => {
    memberRole = 'member';
    commitBeforeLock = () => {
      row = {
        ...ELEMENT,
        availabilityMode: PersonaAvailabilityMode.ALL_BRANDS,
      };
    };

    await expect(
      service.update(actor, ELEMENT_ID, { label: 'Renamed' }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(row?.label).toBe('Paris loft');
  });

  it('answers not-found when the element was deleted just before the lock', async () => {
    commitBeforeLock = () => {
      row = null;
    };

    await expect(
      service.update(actor, ELEMENT_ID, { handle: 'neon-set' }),
    ).rejects.toBeInstanceOf(NotFoundException);
  });
});
