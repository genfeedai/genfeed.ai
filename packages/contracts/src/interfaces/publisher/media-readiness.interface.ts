import type { CredentialPlatform } from '../..';
import type {
  MediaProbe,
  MediaProbeFailure,
  MediaReadinessKind,
  MediaReadinessReport,
} from '../../api-types/contracts/media-readiness.contract';

/**
 * Ports for the deterministic media readiness gate (#4878).
 *
 * Publish paths depend on `IMediaReadinessGate` rather than the concrete API
 * service so the gate stays optional for callers constructed outside Nest DI
 * (the publish-approvals factory) and trivially fakeable in specs.
 */

/**
 * Set when the asset is a copy converted to fit one channel. The copy row
 * exists before its file does, so its state decides what can be checked.
 */
export interface IMediaReadinessConversion {
  /** Why the conversion failed, when it did. */
  reason?: string;
  state: 'failed' | 'processing' | 'ready';
}

/** One attached asset paired with whatever probe metadata it already carries. */
export interface IMediaReadinessAsset {
  assetId: string;
  conversion?: IMediaReadinessConversion;
  kind: MediaReadinessKind;
  probe: MediaProbe | null;
  /** Why `probe` is null; an omitted reason reads as `unavailable`. */
  probeFailure?: MediaProbeFailure;
}

/** Input to the pure evaluator: probed assets against the post's platforms. */
export interface IMediaReadinessEvaluationInput {
  assets: readonly IMediaReadinessAsset[];
  platforms: readonly CredentialPlatform[];
  /**
   * Attached ids the tenant-scoped lookup did not return. They are reported as
   * blocking `asset` diagnostics so an id the gate never examined cannot read
   * as a clean result.
   */
  unresolvedAssetIds?: readonly string[];
}

/** Input to the service: asset ids it resolves and probes itself. */
export interface IMediaReadinessRequest {
  assetIds: readonly string[];
  organizationId: string;
  platforms: readonly CredentialPlatform[];
}

export interface IMediaReadinessGate {
  evaluatePublishReadiness(
    request: IMediaReadinessRequest,
  ): Promise<MediaReadinessReport>;
}
