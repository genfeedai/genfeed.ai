import type { GenerationHarnessJson } from '@api/collections/ingredients/utils/generation-harness-update.util';
import type { IWatermarkExportRequest } from '@genfeedai/contracts/interfaces';

/** The clean picture a layer is laid over. */
export interface StillBrandLayerSource {
  brandId: string | null;
  harness: GenerationHarnessJson;
  id: string;
  organizationId: string;
  s3Key: string | null;
  userId: string | null;
}

/** Everything laid over the picture, as the renderer takes it. */
export type StillBrandLayerPlan = Pick<
  IWatermarkExportRequest,
  'layers' | 'title'
>;
