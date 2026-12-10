import type { IStudioLook } from '@genfeedai/contracts/interfaces';
import type { PromptCommand } from '@genfeedai/props/prompt-bars/prompt-command.props';
import type {
  StudioComposerPreset,
  StudioPresetCommandCollection,
  StudioPresetCommandLabels,
  StudioPresetCommands,
  StudioPresetCommandTarget,
} from '@/features/studio/props/studio-playground.props';

const NON_ALPHANUMERIC_RUNS_PATTERN = /[^a-z0-9]+/g;
const EDGE_HYPHENS_PATTERN = /^-+|-+$/g;

function toCommandName(label: string, fallback: string): string {
  const slug = label
    .toLowerCase()
    .replace(NON_ALPHANUMERIC_RUNS_PATTERN, '-')
    .replace(EDGE_HYPHENS_PATTERN, '');
  return slug || fallback;
}

function describeLook(look: IStudioLook): string {
  return [look.style, look.mood, look.lighting, look.aspectRatio]
    .filter((part): part is string => Boolean(part?.trim()))
    .join(' · ');
}

/**
 * The `/` menu entries for one Studio type: built-in presets first, then the
 * operator's saved looks. Names are what the operator types after `/`, so
 * they come from labels and stay unique within the menu.
 */
export function buildStudioPresetCommands(
  systemPresets: readonly StudioComposerPreset[],
  looks: readonly IStudioLook[],
  labels: StudioPresetCommandLabels,
  collections: readonly StudioPresetCommandCollection[] = [],
): StudioPresetCommands {
  const commands: PromptCommand[] = [];
  const targets = new Map<string, StudioPresetCommandTarget>();
  const claim = (base: string): string => {
    let name = base;
    for (let suffix = 2; targets.has(name); suffix += 1) {
      name = `${base}-${suffix}`;
    }
    return name;
  };

  for (const { preset, group } of [
    ...systemPresets.map((preset) => ({ preset, group: labels.presets })),
    ...collections.flatMap((collection) =>
      collection.presets.map((preset) => ({ preset, group: collection.label })),
    ),
  ]) {
    const name = claim(toCommandName(preset.label, preset.key));
    targets.set(name, { systemPreset: preset });
    commands.push({
      description: preset.description,
      group,
      iconKey: preset.type,
      kind: 'preset',
      label: preset.label,
      name,
    });
  }

  for (const look of looks) {
    const name = claim(toCommandName(look.label, `look-${look.id}`));
    targets.set(name, { look });
    commands.push({
      description: describeLook(look) || look.label,
      group: labels.savedLooks,
      iconKey: 'look',
      kind: 'preset',
      label: look.label,
      name,
    });
  }

  return { commands, targets };
}
