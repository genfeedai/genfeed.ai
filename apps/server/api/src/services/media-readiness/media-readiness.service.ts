import { readChannelVideoConversion } from '@api/services/channel-video/channel-video.constants';
import { FilesClientService } from '@api/services/files-microservice/client/files-client.service';
import { resolveMediaKind } from '@api/services/media-readiness/media-kind.util';
import {
  evaluateMediaReadiness,
  hasPlatformMediaSpecs,
} from '@api/services/media-readiness/media-readiness.evaluator';
import { AuthorizedMediaUrlService } from '@api/services/media-urls/authorized-media-url.service';
import { scopedWhere } from '@api/tenancy/scoped-where';
import {
  type MediaProbe,
  type MediaProbeFailure,
  type MediaReadinessKind,
  type MediaReadinessReport,
  mediaProbeSchema,
} from '@genfeedai/contracts/api-types/contracts';
import type {
  IMediaReadinessAsset,
  IMediaReadinessConversion,
  IMediaReadinessGate,
  IMediaReadinessRequest,
} from '@genfeedai/contracts/interfaces';
import { LoggerService } from '@libs/logger/logger.service';
import { PrismaService } from '@libs/prisma/prisma.service';
import { Traced } from '@libs/tracing/traced';
import { getErrorMessage } from '@libs/utils/error/get-error-message.util';
import { HttpStatus, Injectable } from '@nestjs/common';
import { isAxiosError } from 'axios';

/**
 * Deterministic pre-publish media readiness (#4878).
 *
 * Resolves the assets attached to a publish, reuses their persisted probe
 * metadata (probing once through the files service when an asset has none),
 * and evaluates every seeded platform media spec. No provider call and no
 * model call happens here — publish paths run this *before* dispatch so a
 * spec violation is reported instead of bounced back as a provider error.
 *
 * Probing is lazy rather than hooked into every upload and generation
 * completion: an ingredient reaches `GENERATED` from around twenty call sites,
 * and probing on first publish covers all of them — plus uploads, imports and
 * rows that predate this field — without adding a files-service round trip to
 * the upload path. The result is persisted on that first evaluation, so every
 * later publish of the same asset reads it back for free.
 */

type LoadedAssets = {
  candidates: ProbeableAsset[];
  unresolvedAssetIds: string[];
};

type MeasuredReadiness = {
  /** What was measured, even when it could not be stored on the asset. */
  probes: ReadonlyMap<string, MediaProbe>;
  report: MediaReadinessReport;
};

type ProbeOutcome = Pick<IMediaReadinessAsset, 'probe' | 'probeFailure'>;

type ProbeableAsset = {
  assetId: string;
  conversion?: IMediaReadinessConversion;
  fileSize: number | null;
  kind: MediaReadinessKind;
  persistedProbe: MediaProbe | null;
  url: string | null;
};

const EMPTY_REPORT: Omit<MediaReadinessReport, 'checkedAt'> = {
  diagnostics: [],
  isBlocked: false,
};

/**
 * Only these two statuses are the files service's verdict on the file. Every
 * other failure (timeout, 5xx, refused download) says nothing about it.
 */
function readProbeFailure(error: unknown): MediaProbeFailure {
  switch (isAxiosError(error) ? error.response?.status : undefined) {
    case HttpStatus.PAYLOAD_TOO_LARGE:
      return 'too_large';
    case HttpStatus.UNPROCESSABLE_ENTITY:
      return 'unreadable';
    default:
      return 'unavailable';
  }
}

@Traced()
@Injectable()
export class MediaReadinessService implements IMediaReadinessGate {
  private readonly constructorName = String(this.constructor.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly filesClientService: FilesClientService,
    private readonly loggerService: LoggerService,
    private readonly mediaUrlService: AuthorizedMediaUrlService,
  ) {}

  async evaluatePublishReadiness(
    request: IMediaReadinessRequest,
  ): Promise<MediaReadinessReport> {
    return (await this.measure(request)).report;
  }

  /** The readiness report together with the measurements behind it. */
  async measure(request: IMediaReadinessRequest): Promise<MeasuredReadiness> {
    const platforms = request.platforms.filter((platform) =>
      hasPlatformMediaSpecs(platform),
    );
    const assetIds = Array.from(new Set(request.assetIds)).filter(
      (assetId) => assetId.length > 0,
    );
    if (platforms.length === 0 || assetIds.length === 0) {
      return {
        probes: new Map(),
        report: { ...EMPTY_REPORT, checkedAt: new Date().toISOString() },
      };
    }

    const loaded = await this.loadAssets(request.organizationId, assetIds);
    const assets: IMediaReadinessAsset[] = [];
    const probes = new Map<string, MediaProbe>();
    for (const candidate of loaded.candidates) {
      const { assetId, conversion, kind } = candidate;
      // A copy without a file yet must not be probed: the outcome would read
      // as an outage rather than as a conversion that is still running.
      const outcome =
        conversion && conversion.state !== 'ready'
          ? { probe: null }
          : await this.resolveProbe(request.organizationId, candidate);
      assets.push({ assetId, conversion, kind, ...outcome });
      if (outcome.probe) {
        probes.set(assetId, outcome.probe);
      }
    }

    return {
      probes,
      report: evaluateMediaReadiness({
        assets,
        platforms,
        unresolvedAssetIds: loaded.unresolvedAssetIds,
      }),
    };
  }

  private async loadAssets(
    organizationId: string,
    assetIds: readonly string[],
  ): Promise<LoadedAssets> {
    const rows = await this.prisma.ingredient.findMany({
      select: {
        category: true,
        cdnUrl: true,
        fileSize: true,
        generationError: true,
        generationSource: true,
        id: true,
        mediaProbe: true,
        status: true,
      },
      where: scopedWhere(organizationId, { id: { in: [...assetIds] } }),
    });

    // An id the tenant-scoped query did not return is unresolved. Rows it did
    // return but whose category carries no measurable media (text, source) are
    // resolved and simply have nothing to check — the two must not be
    // conflated, or a text attachment would block its own publish.
    const resolvedIds = new Set(rows.map((row) => row.id));
    const candidates = rows.flatMap((row) => {
      const kind = resolveMediaKind(row.category);
      if (!kind) {
        return [];
      }
      return [
        {
          assetId: row.id,
          conversion: readChannelVideoConversion(row),
          fileSize: row.fileSize ?? null,
          kind,
          persistedProbe: this.parsePersistedProbe(row.id, row.mediaProbe),
          url: row.cdnUrl ?? null,
        },
      ];
    });

    return {
      candidates,
      unresolvedAssetIds: assetIds.filter(
        (assetId) => !resolvedIds.has(assetId),
      ),
    };
  }

  private parsePersistedProbe(
    assetId: string,
    value: unknown,
  ): MediaProbe | null {
    if (!value || typeof value !== 'object') {
      return null;
    }
    const parsed = mediaProbeSchema.safeParse(value);
    if (!parsed.success) {
      this.loggerService.warn(
        `${this.constructorName} discarding unreadable media probe`,
        { assetId },
      );
      return null;
    }
    return parsed.data;
  }

  /**
   * Reuse the persisted probe when present, otherwise probe once through the
   * files service and persist the result so later publishes are free.
   */
  private async resolveProbe(
    organizationId: string,
    asset: ProbeableAsset,
  ): Promise<ProbeOutcome> {
    if (asset.persistedProbe) {
      return { probe: asset.persistedProbe };
    }

    let probe: MediaProbe;
    try {
      const url = await this.resolveOutgoingUrl(organizationId, asset);
      if (!url) {
        return { probe: null, probeFailure: 'unavailable' };
      }
      const probed = await this.filesClientService.probeMediaFromUrl(
        url,
        asset.kind,
      );
      // ffprobe reports the size of what it downloaded; fall back to the
      // recorded upload size when the transport did not expose one.
      probe = {
        ...probed,
        sizeBytes: probed.sizeBytes ?? asset.fileSize,
      };
    } catch (error: unknown) {
      this.loggerService.error(
        `${this.constructorName} failed to probe asset media`,
        error,
        {
          assetId: asset.assetId,
          reason: getErrorMessage(error, {
            fallback: String,
            messageSource: 'error-instance',
          }),
        },
      );
      return { probe: null, probeFailure: readProbeFailure(error) };
    }

    // Persistence is a cache write. Losing it costs a re-probe next time; it
    // must not downgrade a measurement we already hold into "unprobed".
    try {
      await this.persistProbe(organizationId, asset.assetId, probe);
    } catch (error: unknown) {
      this.loggerService.warn(
        `${this.constructorName} failed to persist asset media probe`,
        {
          assetId: asset.assetId,
          reason: getErrorMessage(error, {
            fallback: String,
            messageSource: 'error-instance',
          }),
        },
      );
    }
    return { probe };
  }

  /**
   * The URL of the file the provider will fetch. Authorized delivery leaves
   * `cdnUrl` null on purpose, so the publisher's own grant is the only way to
   * read the asset there.
   */
  private async resolveOutgoingUrl(
    organizationId: string,
    asset: ProbeableAsset,
  ): Promise<string | null> {
    if (!this.mediaUrlService.isEnabled) {
      return asset.url;
    }
    const urls = await this.mediaUrlService.issuePostPublish(organizationId, [
      asset.assetId,
    ]);
    return urls.get(asset.assetId) ?? null;
  }

  private async persistProbe(
    organizationId: string,
    assetId: string,
    probe: MediaProbe,
  ): Promise<void> {
    await this.prisma.ingredient.updateMany({
      data: {
        mediaProbe: probe,
        mediaProbedAt: new Date(probe.probedAt),
      },
      where: scopedWhere(organizationId, { id: assetId }),
    });
  }
}
