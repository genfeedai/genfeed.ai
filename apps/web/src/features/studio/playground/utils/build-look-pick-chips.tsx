import type { GenerationSetup } from '@genfeedai/contracts/interfaces/studio/generation-setup.interface';
import { Camera, Palette, Video } from 'lucide-react';
import type {
  GenerationSetupFieldSetter,
  GenerationSetupLookOptions,
} from '@/features/studio/props/generation-setup.props';
import type { PromptBarContextGroup } from '@/features/studio/props/prompt-bar-context-row.props';

/** The Look picks that read as a tag on the prompt, in the order they show. */
const PICK_FIELDS = [
  { icon: Palette, key: 'style' },
  { icon: Camera, key: 'camera' },
  { icon: Video, key: 'cameraMovement' },
] as const;

interface BuildLookPickChipsInput {
  lookOptions: GenerationSetupLookOptions;
  onSetField: GenerationSetupFieldSetter;
  removeLabel: (label: string) => string;
  setup: GenerationSetup;
}

/**
 * The style, camera and camera move a person picked, as removable chips for the
 * context row above the prompt, so what rides along with the prompt is visible.
 */
export function buildLookPickChips({
  lookOptions,
  onSetField,
  removeLabel,
  setup,
}: BuildLookPickChipsInput): PromptBarContextGroup {
  return {
    id: 'look-picks',
    items: PICK_FIELDS.flatMap(({ icon: Icon, key }) => {
      const value = setup.values[key];
      const label = value
        ? lookOptions[key]?.find((option) => String(option.key) === value)
            ?.label
        : undefined;
      if (!label) return [];
      return [
        {
          icon: <Icon aria-hidden="true" className="size-3.5" />,
          id: `look-pick-${key}`,
          label,
          onRemove: () => onSetField(key, ''),
          removeLabel: removeLabel(label),
        },
      ];
    }),
  };
}
