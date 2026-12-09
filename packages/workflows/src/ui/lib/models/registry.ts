import type { LipSyncModel } from '@genfeedai/contracts/types';

export interface LipSyncModelConfig {
  value: LipSyncModel;
  label: string;
  supportsImage: boolean;
}

export const LIPSYNC_MODELS: LipSyncModelConfig[] = [
  {
    label: 'HeyGen Photo Avatar (Image)',
    supportsImage: true,
    value: 'heygen/avatar',
  },
  {
    label: 'Sync Labs Pro (Video)',
    supportsImage: false,
    value: 'sync/lipsync-2-pro',
  },
  { label: 'Sync Labs (Video)', supportsImage: false, value: 'sync/lipsync-2' },
];

export const LIPSYNC_SYNC_MODES = [
  { label: 'Loop', value: 'loop' as const },
  { label: 'Bounce', value: 'bounce' as const },
  { label: 'Cut Off', value: 'cut_off' as const },
  { label: 'Silence', value: 'silence' as const },
  { label: 'Remap', value: 'remap' as const },
];

export const DEFAULT_LIPSYNC_MODEL: LipSyncModel = 'heygen/avatar';

export function getLipSyncModelLabel(model: LipSyncModel): string {
  return LIPSYNC_MODELS.find((m) => m.value === model)?.label ?? model;
}

export function lipSyncModelSupportsImage(model: LipSyncModel): boolean {
  return LIPSYNC_MODELS.find((m) => m.value === model)?.supportsImage ?? false;
}
