import { personaReferencesAnyWhere } from '@api/collections/personas/utils/persona-references.util';
import { quoteSnapshotHash } from '@api/helpers/utils/credits/quote-snapshot.util';
import {
  classifyInternalMediaUrl,
  internalMediaHosts,
} from '@api/helpers/utils/reference/internal-media-url.util';
import type { FilesClientService } from '@api/services/files-microservice/client/files-client.service';
import {
  resolveAssetStorageKey,
  trustedAssetKey,
} from '@api/services/media-urls/asset-storage-key.util';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { DRAFT_GENERATION_CONFIG } from '@genfeedai/contracts/constants';
import type { ConfigService } from '@libs/config/config.service';
import { traced } from '@libs/tracing/traced';
import { BadRequestException } from '@nestjs/common';
import { z } from 'zod';

export class KleinPictureError extends BadRequestException {
  constructor(index: number) {
    super(
      `We couldn't measure reference picture ${index}. Please upload it again or remove it.`,
    );
  }
}

const size = z.object({
  width: z.number().int().positive(),
  height: z.number().int().positive(),
});
const stored = size.extend({ kind: z.literal('image') });
const assetPath =
  /^(?:(?:ingredients\/)?images|references|logos|banners)\/([\w-]+)$/;
const queryOrHash = /[?#]/;
const recordId = /^[\w-]+$/;

interface GrantedPicture {
  brandId: string;
  id: string;
  owner: string;
}

/** Server-only. Bind the admitted ID to the exact URL, including opaque signed paths. */
export type KleinGrants = ReadonlyMap<string, GrantedPicture>;

export function bindKleinGrants(
  brandId: string,
  ids: readonly string[],
  urls: readonly string[],
  owners: ReadonlyMap<string, string>,
): KleinGrants {
  const grants = new Map<string, GrantedPicture>();
  for (const [index, id] of ids.entries()) {
    const owner = owners.get(id);
    const url = urls[index];
    if (owner && url) grants.set(url, { brandId, id, owner });
  }
  return grants;
}

const previewPath = /^\/(?:ingredients\/)?images\/([\w-]+)$/;

export function kleinPreviewIds(
  config: ConfigService,
  urls: readonly string[],
) {
  const hosts = internalMediaHosts([
    config.cdnUrl,
    config.ingredientsEndpoint,
    config.apiUrl,
  ]);
  return urls.map((value) => {
    const url = URL.parse(value);
    if (
      !url ||
      !hosts.size ||
      !classifyInternalMediaUrl(value, hosts).isInternal
    )
      return '';
    return previewPath.exec(url.pathname)?.[1] ?? '';
  });
}

/** Read through the recipient's live grant, never through an unscoped owner lookup. */
async function grantedPicture(
  prisma: PrismaService,
  organizationId: string,
  { owner, id, brandId }: GrantedPicture,
) {
  const grant = await prisma.personaGrant.findFirst({
    where: {
      recipientOrganizationId: organizationId,
      ownerOrganizationId: owner,
      revokedAt: null,
      OR: [
        { availabilityMode: 'ALL_BRANDS' },
        {
          availabilityMode: 'SELECTED_BRANDS',
          availableBrandIds: { has: brandId },
        },
      ],
      persona: {
        is: {
          organizationId: owner,
          isDeleted: false,
          OR: personaReferencesAnyWhere([id]),
        },
      },
    },
    select: {
      ownerOrganization: {
        select: {
          ingredients: {
            where: {
              id,
              organizationId: owner,
              isDeleted: false,
              category: 'IMAGE',
            },
            select: { s3Key: true, mediaProbe: true },
          },
        },
      },
    },
  });
  return grant?.ownerOrganization.ingredients[0];
}

/** Ignore rotating signatures when checking the final list against the frozen quote. */
export function kleinReferenceHash(
  images: readonly string[],
  inputMegapixels: number,
) {
  return quoteSnapshotHash({
    images: images.map((value) => value.split('?')[0]),
    inputMegapixels,
  });
}

async function pixelsForPicture(
  prisma: PrismaService,
  files: FilesClientService,
  config: ConfigService,
  organizationId: string,
  value: string,
  granted?: GrantedPicture,
) {
  if (granted) {
    const image = await grantedPicture(prisma, organizationId, granted);
    if (!image) return null;
    return imageSize(files, image);
  }
  const hosts = internalMediaHosts([
    config.cdnUrl,
    config.ingredientsEndpoint,
    config.apiUrl,
  ]);
  const internal = classifyInternalMediaUrl(value, hosts);
  // Storyboard supplies tenant asset IDs. User URLs only identify records, never probe targets.
  const path =
    value.startsWith('/') && !value.startsWith('//')
      ? value.split(queryOrHash)[0]
      : hosts.size
        ? URL.parse(value)?.pathname
        : undefined;
  const key =
    internal.isInternal && path
      ? trustedAssetKey(decodeURIComponent(path.slice(1)))
      : null;
  const id = recordId.test(value)
    ? value
    : key
      ? assetPath.exec(key)?.[1]
      : undefined;
  if (!id && !key) return null;
  const ingredient = await prisma.ingredient.findFirst({
    where: {
      organizationId,
      isDeleted: false,
      category: 'IMAGE',
      OR: [...(id ? [{ id }] : []), ...(key ? [{ s3Key: key }] : [])],
    },
    select: { s3Key: true, mediaProbe: true },
  });
  if (ingredient) return imageSize(files, ingredient);
  const asset = await prisma.asset.findFirst({
    where: {
      parentOrgId: organizationId,
      isDeleted: false,
      OR: [...(id ? [{ id }] : []), ...(key ? [{ cloudObjectKey: key }] : [])],
      category: { in: ['REFERENCE', 'LOGO', 'BANNER'] },
    },
    select: {
      id: true,
      category: true,
      parentType: true,
      cloudObjectKey: true,
      originalWidth: true,
      originalHeight: true,
    },
  });
  if (!asset) return null;
  const dimensions = size.safeParse({
    width: asset.originalWidth,
    height: asset.originalHeight,
  });
  if (dimensions.success) return dimensions.data;
  return probeImage(files, resolveAssetStorageKey(asset));
}

function imageSize(
  files: FilesClientService,
  ingredient: { mediaProbe: unknown; s3Key: string | null },
) {
  const probe = stored.safeParse(ingredient.mediaProbe);
  return probe.success ? probe.data : probeImage(files, ingredient.s3Key);
}

async function probeImage(files: FilesClientService, objectKey: string | null) {
  const source = trustedAssetKey(objectKey ?? null);
  if (!source) return null;
  const signed = await files.getPresignedDownloadUrlForObjectKey(source);
  return size.parse(await files.probeMediaFromUrl(signed, 'image'));
}

export const measureKleinReferences = traced(
  'measureKleinReferences',
  async (
    prisma: PrismaService,
    files: FilesClientService | undefined,
    config: ConfigService | undefined,
    organizationId: string | undefined,
    images: unknown,
    grants?: KleinGrants,
  ) => {
    if (!Array.isArray(images))
      throw new BadRequestException(
        'The reference pictures could not be read. Please upload them again.',
      );
    if (images.length > DRAFT_GENERATION_CONFIG.maxReferences)
      throw new BadRequestException(
        `Choose at most ${DRAFT_GENERATION_CONFIG.maxReferences} reference pictures.`,
      );
    if (!images.length) return { inputMegapixels: 0 };
    let pixels = 0;
    for (const [index, value] of images.entries()) {
      const dimensions =
        files && config && organizationId && typeof value === 'string'
          ? await pixelsForPicture(
              prisma,
              files,
              config,
              organizationId,
              value,
              grants?.get(value),
            ).catch(() => null)
          : null;
      if (!dimensions) throw new KleinPictureError(index + 1);
      pixels += dimensions.width * dimensions.height;
      if (!Number.isSafeInteger(pixels)) throw new KleinPictureError(index + 1);
    }
    const inputMegapixels = pixels / 1_000_000;
    return {
      inputMegapixels,
      referenceEvidenceHash: kleinReferenceHash(images, inputMegapixels),
    };
  },
);
