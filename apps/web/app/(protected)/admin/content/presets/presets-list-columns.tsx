import type { IOrganization } from '@genfeedai/contracts/interfaces';
import type { Preset } from '@models/elements/preset.model';
import { Badge } from '@ui/primitives/badge';
import { SimpleTooltip } from '@ui/primitives/tooltip';
import { useTranslations } from 'next-intl';

export function PresetLabelCell({ preset }: { preset: Preset }) {
  return (
    <div className="max-w-40 overflow-hidden break-words whitespace-pre-line line-clamp-1">
      {preset.label || '-'}
    </div>
  );
}

/**
 * A preset with no organization is a platform preset every organization loads.
 * The list does not populate the organization, so ownership reads off the
 * scalar `organizationId`.
 */
export function PresetOrganizationCell({ preset }: { preset: Preset }) {
  const translate = useTranslations('pages.adminContent.presets');
  const organization = preset.organization as IOrganization | undefined;
  const isSystemPreset = !preset.organizationId;

  return (
    <Badge variant={isSystemPreset ? 'outline' : 'default'}>
      {isSystemPreset
        ? translate('system')
        : organization?.label || translate('organization')}
    </Badge>
  );
}

export function PresetKeyCell({ preset }: { preset: Preset }) {
  return <span className="font-mono text-sm">{preset.key || '-'}</span>;
}

export function PresetCategoryCell({ preset }: { preset: Preset }) {
  if (!preset.category) {
    return '-';
  }

  return <Badge variant="outline">{preset.category}</Badge>;
}

/** The settings an operator scans for; the edit modal shows the full recipe. */
export function PresetDefaultsCell({ preset }: { preset: Preset }) {
  const translate = useTranslations('pages.adminContent.presets.defaults');
  const defaults = [
    preset.aspectRatio
      ? translate('aspect', { value: preset.aspectRatio })
      : null,
    typeof preset.duration === 'number'
      ? translate('duration', { value: preset.duration })
      : null,
    preset.style ? translate('style', { value: preset.style }) : null,
  ].filter((value): value is string => value !== null);

  return defaults.length > 0 ? (
    <div className="flex max-w-56 flex-col items-start gap-2 text-xs">
      {defaults.map((def) => (
        <Badge
          className="max-w-full overflow-hidden"
          isMono
          key={def}
          variant="outline"
        >
          <SimpleTooltip label={def}>
            <span className="truncate">{def}</span>
          </SimpleTooltip>
        </Badge>
      ))}
    </div>
  ) : (
    '-'
  );
}
