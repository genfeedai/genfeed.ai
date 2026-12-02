import { OptionTile, OptionTileGroup } from '@ui/primitives/option-tile';
import { CircleUser, Film } from 'lucide-react';
import { useTranslations } from 'next-intl';
import type {
  ClipperModeSelectorProps,
  ClipperResultMode,
} from '@/props/studio/clipper.props';

const MODE_OPTIONS: Array<{
  descriptionKey: 'modeRawCutDescription' | 'modeAvatarDescription';
  icon: typeof Film;
  labelKey: 'modeRawCut' | 'modeAvatar';
  value: ClipperResultMode;
}> = [
  {
    descriptionKey: 'modeRawCutDescription',
    icon: Film,
    labelKey: 'modeRawCut',
    value: 'raw-cut',
  },
  {
    descriptionKey: 'modeAvatarDescription',
    icon: CircleUser,
    labelKey: 'modeAvatar',
    value: 'avatar',
  },
];

export default function ClipperModeSelector({
  mode,
  onModeChange,
}: ClipperModeSelectorProps) {
  const translate = useTranslations('pages.studioClipper');

  const selectionLabels = useTranslations('ui.selectionGroups');
  return (
    <fieldset>
      <legend className="mb-2 text-sm font-medium text-foreground">
        {translate('generationMode')}
      </legend>
      <OptionTileGroup
        ariaLabel={selectionLabels('generationMode')}
        className="sm:grid-cols-2"
        columns={1}
        onValueChange={onModeChange}
        value={mode}
      >
        {MODE_OPTIONS.map((option) => {
          const Icon = option.icon;

          return (
            <OptionTile
              description={translate(option.descriptionKey)}
              icon={<Icon aria-hidden="true" className="size-4" />}
              key={option.value}
              size="lg"
              title={translate(option.labelKey)}
              value={option.value}
            />
          );
        })}
      </OptionTileGroup>
    </fieldset>
  );
}
