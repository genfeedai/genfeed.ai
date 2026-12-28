import { brandAvailabilityWhere } from '@api/collections/personas/utils/persona-availability.util';
import { PERSONA_REFERENCES_SELECT } from '@api/collections/personas/utils/persona-references.util';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { scopedWhere } from '@api/tenancy/scoped-where';
import { PersonaAvailabilityMode, PersonaStatus } from '@genfeedai/contracts';
import type {
  CharacterAvailability,
  PersonaAvailabilityFields,
} from '@genfeedai/contracts/interfaces';
import type { Prisma } from '@genfeedai/prisma';
import { runSharedCharacterCheck } from '@libs/prisma/brand-limit.context';
import { traced } from '@libs/tracing/traced';

/**
 * `Persona.config` key of a deleted duplicate, naming the character it was
 * merged into. Old ids and handles are followed through it.
 */
export const MERGED_INTO_KEY = 'mergedInto';

type PersonaReader = Pick<PrismaService, 'persona'>;

export function readPersonaConfig(config: unknown): Record<string, unknown> {
  return config && typeof config === 'object' && !Array.isArray(config)
    ? { ...config }
    : {};
}

function readMergedInto(config: unknown): string | null {
  const id = readPersonaConfig(config)[MERGED_INTO_KEY];
  return typeof id === 'string' && id ? id : null;
}

/**
 * The brands the kept character must reach so nobody who used the duplicate
 * loses the person: its own plus the duplicate's.
 */
export function mergedAvailability(
  kept: PersonaAvailabilityFields,
  duplicate: PersonaAvailabilityFields,
): CharacterAvailability {
  const { ALL_BRANDS, OWNING_BRAND, SELECTED_BRANDS } = PersonaAvailabilityMode;
  if (
    kept.availabilityMode === ALL_BRANDS ||
    duplicate.availabilityMode === ALL_BRANDS
  ) {
    return { availabilityMode: ALL_BRANDS, availableBrandIds: [] };
  }
  const reach = (persona: PersonaAvailabilityFields) => [
    ...(persona.brandId ? [persona.brandId] : []),
    ...(persona.availabilityMode === SELECTED_BRANDS
      ? (persona.availableBrandIds ?? [])
      : []),
  ];
  const own = new Set(reach(kept));
  if (reach(duplicate).every((brandId) => own.has(brandId))) {
    return {
      availabilityMode:
        (kept.availabilityMode as PersonaAvailabilityMode) ?? OWNING_BRAND,
      availableBrandIds: [...(kept.availableBrandIds ?? [])],
    };
  }
  return {
    availabilityMode: SELECTED_BRANDS,
    availableBrandIds: [...new Set([...own, ...reach(duplicate)])],
  };
}

/**
 * Merged duplicates, for telling which character they stand for. A limit hides
 * a deleted character of another brand, also one that was shared with the
 * caller's brand and used there. So this reads past it, held to the duplicates
 * one brand of the caller could use. The kept character is always read under
 * the limit.
 */
function readMergedRows(
  client: PersonaReader,
  params: { brandId: string; organizationId: string },
  where: Prisma.PersonaWhereInput,
) {
  return runSharedCharacterCheck(() =>
    client.persona.findMany({
      orderBy: { updatedAt: 'asc' },
      select: { config: true, handle: true, id: true },
      where: scopedWhere(params.organizationId, {
        ...where,
        AND: [brandAvailabilityWhere(params.brandId)],
        isDeleted: true,
      }),
    }),
  );
}

/**
 * The character an id stands for now in a brand that could use it; the same id
 * when it was never merged, or the brand never had it.
 */
export const followMergedPersonaId = traced(
  'followMergedPersonaId',
  async (
    client: PersonaReader,
    params: { brandId: string; organizationId: string; personaId: string },
  ): Promise<string> => {
    const [merged] = await readMergedRows(client, params, {
      id: params.personaId,
    });
    return (merged && readMergedInto(merged.config)) || params.personaId;
  },
);

/**
 * Which character each handle of a merged duplicate stands for, in the brands
 * that could use the duplicate. The latest merge wins. Callers pass handles no
 * live character holds, and check the kept character's own access.
 */
async function findMergedHandles(
  client: PersonaReader,
  params: {
    brandId: string;
    handles: readonly string[];
    organizationId: string;
  },
): Promise<Map<string, string>> {
  if (params.handles.length === 0) {
    return new Map();
  }
  const rows = await readMergedRows(client, params, {
    handle: { in: [...params.handles] },
  });
  return new Map(
    rows.flatMap(({ config, handle }) => {
      const keptId = readMergedInto(config);
      return handle && keptId ? [[handle.toLowerCase(), keptId] as const] : [];
    }),
  );
}

/**
 * Characters behind the handles of merged duplicates, so a prompt written
 * before the merge still finds the person. The kept character must itself be
 * active and usable by the brand.
 */
export const findMergedHandleRows = traced(
  'findMergedHandleRows',
  async (
    client: PersonaReader,
    params: {
      brandId: string;
      handles: readonly string[];
      organizationId: string;
    },
  ) => {
    const keptIdByHandle = await findMergedHandles(client, params);
    if (keptIdByHandle.size === 0) {
      return [];
    }
    const kept = await client.persona.findMany({
      select: {
        avatarIngredientId: true,
        id: true,
        references: PERSONA_REFERENCES_SELECT,
      },
      where: scopedWhere(params.organizationId, {
        AND: [brandAvailabilityWhere(params.brandId)],
        id: { in: [...new Set(keptIdByHandle.values())] },
        status: PersonaStatus.ACTIVE,
      }),
    });
    return [...keptIdByHandle].flatMap(([handle, keptId]) => {
      const row = kept.find((candidate) => candidate.id === keptId);
      return row ? [{ ...row, handle }] : [];
    });
  },
);

/**
 * The duplicates merged into each of the given characters that the brand could
 * use, the same ones whose handles {@link findMergedHandleRows} follows there.
 */
export const findMergedDuplicates = traced(
  'findMergedDuplicates',
  async (
    client: PersonaReader,
    params: {
      brandId: string;
      keptIds: readonly string[];
      organizationId: string;
    },
  ): Promise<Map<string, { handle: string | null; id: string }[]>> => {
    const byKeptId = new Map<string, { handle: string | null; id: string }[]>();
    if (params.keptIds.length === 0) {
      return byKeptId;
    }
    const rows = await readMergedRows(client, params, {
      OR: params.keptIds.map((id) => ({
        config: { equals: id, path: [MERGED_INTO_KEY] },
      })),
    });
    for (const { config, handle, id } of rows) {
      const keptId = readMergedInto(config);
      if (keptId) {
        byKeptId.set(keptId, [...(byKeptId.get(keptId) ?? []), { handle, id }]);
      }
    }
    return byKeptId;
  },
);
