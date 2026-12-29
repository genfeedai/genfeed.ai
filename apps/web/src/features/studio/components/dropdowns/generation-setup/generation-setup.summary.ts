import { normalizeMusicSettings } from '@genfeedai/contracts/constants';
import type {
  GenerationSetupSummary,
  GenerationSetupSummaryInput,
} from '@/features/studio/props/generation-setup.props';

/**
 * What the Advanced chips show for a setup: the chosen clip length and whether
 * any Look field applies to this type.
 */
export function summarizeGenerationSetup({
  formatDuration,
  inputControls,
  lookOptions,
  setup,
}: GenerationSetupSummaryInput): GenerationSetupSummary {
  const duration =
    setup.values.type === 'music'
      ? normalizeMusicSettings(setup.values.modelKey, setup.values).duration
      : setup.values.duration;

  return {
    durationLabel: duration ? formatDuration(duration) : '',
    hasLookFields: Object.entries(lookOptions).some(
      ([key, options]) =>
        (options?.length ?? 0) > 0 &&
        !(key === 'resolution' && inputControls?.mediaKind === 'video'),
    ),
  };
}
