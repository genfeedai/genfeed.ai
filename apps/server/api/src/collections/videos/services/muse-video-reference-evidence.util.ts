import { createHash } from 'node:crypto';
import {
  measuredSeedanceVideoReference,
  requireSeedanceStoredReferenceKey,
  type SeedanceReferenceQuoteEvidence,
  type SeedanceVideoReferenceEvidence,
} from '@api/collections/videos/services/seedance-reference-evidence.util';
import type { StoredSeedanceReferenceReader } from '@api/collections/videos/services/seedance-reference-measurement.util';
import { traced } from '@libs/tracing/traced';
import { BadRequestException } from '@nestjs/common';

export const MUSE_VIDEO_2_TEXT_ENDPOINT = 'meta/muse-video-2/text-to-video';
export const MUSE_VIDEO_2_IMAGE_ENDPOINT = 'meta/muse-video-2/image-to-video';
export const MUSE_VIDEO_2_REFERENCE_ENDPOINT =
  'meta/muse-video-2/reference-to-video';
export const MUSE_VIDEO_2_CONTINUE_ENDPOINT =
  'meta/muse-video-2/continue-video';
export const MUSE_VIDEO_2_V2V_ENDPOINT = 'meta/muse-video-2/video-to-video';

const MUSE_VIDEO_2_SUB_ENDPOINTS: ReadonlySet<string> = new Set([
  MUSE_VIDEO_2_TEXT_ENDPOINT,
  MUSE_VIDEO_2_IMAGE_ENDPOINT,
  MUSE_VIDEO_2_REFERENCE_ENDPOINT,
  MUSE_VIDEO_2_CONTINUE_ENDPOINT,
  MUSE_VIDEO_2_V2V_ENDPOINT,
]);

const SHA256_HEX_PATTERN = /^[a-f0-9]{64}$/;
const MAX_MUSE_VIDEO_REFERENCES = 5;
const MAX_MUSE_VIDEO_TOTAL_SECONDS = 30.2;
const MIN_MUSE_VIDEO_CLIP_SECONDS = 3.8;
const MAX_MUSE_VIDEO_BYTES = 300_000_000;

export function isMuseVideo2SubEndpoint(endpoint: string): boolean {
  return MUSE_VIDEO_2_SUB_ENDPOINTS.has(endpoint);
}

/** Pure validation and hashing for measured Muse Video 2 input clips. */
export function bindMuseVideoReferences(
  endpoint: string,
  organizationId: string,
  references: readonly SeedanceVideoReferenceEvidence[],
): SeedanceReferenceQuoteEvidence {
  const fail = (): never => {
    throw new BadRequestException({
      code: 'MUSE_REFERENCE_EVIDENCE_INVALID',
    });
  };
  if (
    !isMuseVideo2SubEndpoint(endpoint) ||
    !organizationId ||
    !references.length ||
    references.length > MAX_MUSE_VIDEO_REFERENCES
  )
    return fail();
  for (const reference of references) {
    const { width, height, duration, sizeBytes } = reference;
    if (
      !reference.assetId ||
      !reference.sourceKey ||
      reference.organizationId !== organizationId ||
      !SHA256_HEX_PATTERN.test(reference.sourceVersion) ||
      ![width, height, sizeBytes].every(
        (value) => Number.isSafeInteger(value) && value > 0,
      ) ||
      !Number.isFinite(duration) ||
      duration < MIN_MUSE_VIDEO_CLIP_SECONDS ||
      duration > MAX_MUSE_VIDEO_TOTAL_SECONDS ||
      sizeBytes > MAX_MUSE_VIDEO_BYTES
    )
      return fail();
  }
  const inputDuration = references.reduce(
    (total, reference) => total + reference.duration,
    0,
  );
  if (
    !Number.isFinite(inputDuration) ||
    inputDuration > MAX_MUSE_VIDEO_TOTAL_SECONDS
  )
    return fail();
  const canonical = references.map((reference) => ({
    assetId: reference.assetId,
    organizationId: reference.organizationId,
    sourceKey: reference.sourceKey,
    sourceVersion: reference.sourceVersion,
    duration: reference.duration,
    width: reference.width,
    height: reference.height,
    framesPerSecond: reference.framesPerSecond,
    sizeBytes: reference.sizeBytes,
  }));
  return {
    inputDuration,
    referenceEvidenceHash: createHash('sha256')
      .update(
        JSON.stringify({ endpoint, organizationId, references: canonical }),
      )
      .digest('hex'),
  };
}

/** Measure tenant-owned video bytes for Muse continue-video / video-to-video billing. */
export const measureStoredMuseVideoReferences = traced(
  'measureStoredMuseVideoReferences',
  async (
    reader: StoredSeedanceReferenceReader,
    input: {
      endpoint: string;
      organizationId: string;
      assetIds: readonly string[];
    },
  ): Promise<SeedanceVideoReferenceEvidence[]> => {
    const references: SeedanceVideoReferenceEvidence[] = [];
    for (const assetId of input.assetIds) {
      const ingredient = await reader.findStoredVideo(
        assetId,
        input.organizationId,
      );
      const sourceKey = requireSeedanceStoredReferenceKey(ingredient?.s3Key);
      const url =
        await reader.files.getPresignedDownloadUrlForObjectKey(sourceKey);
      const before = await reader.files.fingerprintMedia(url);
      const probe = await reader.files.probeMediaFromUrl(url, 'video');
      const after = await reader.files.fingerprintMedia(url);
      references.push(
        measuredSeedanceVideoReference({
          assetId,
          organizationId: input.organizationId,
          sourceKey,
          url,
          before,
          probe: {
            ...probe,
            frameRate: probe.frameRate ?? 24,
          },
          after,
        }),
      );
    }
    bindMuseVideoReferences(input.endpoint, input.organizationId, references);
    return references;
  },
);
