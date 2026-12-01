import type { Sound } from '@models/ingredients/sound.model';
import type { TableColumn } from '@props/ui/display/table.props';
import ElementScopeBadge from '@ui/display/element-scope-badge/ElementScopeBadge';
import type { BuildSoundsColumnsParams } from '@/features/admin/props/sounds.props';
import {
  SoundActiveCell,
  SoundCategoryCell,
  SoundDefaultCell,
} from './sounds-list-columns';

export function buildSoundsColumns({
  columnLabels,
  updatingIds,
  scope,
  onToggleActive,
  onToggleDefault,
  scopeLabel,
  sortOrderLabel,
}: BuildSoundsColumnsParams): TableColumn<Sound>[] {
  return [
    {
      header: columnLabels.label,
      key: 'label',
      sortable: true,
      subtext: (sound: Sound) => sound.description,
    },
    {
      className: 'font-mono text-sm',
      header: columnLabels.key,
      key: 'key',
      sortable: true,
    },
    {
      header: scopeLabel,
      key: 'isPlatformDefault',
      render: (sound: Sound) => (
        <ElementScopeBadge isPlatformDefault={sound.isPlatformDefault} />
      ),
    },
    {
      className: 'tabular-nums',
      header: sortOrderLabel,
      key: 'sortOrder',
      sortable: true,
      render: (sound: Sound) => sound.sortOrder ?? 0,
    },
    {
      header: columnLabels.category,
      key: 'category',
      render: (sound: Sound) => <SoundCategoryCell sound={sound} />,
    },
    {
      header: columnLabels.active,
      key: 'isActive',
      render: (sound: Sound) => (
        <SoundActiveCell
          sound={sound}
          updatingIds={updatingIds}
          scope={scope}
          onChange={onToggleActive}
        />
      ),
    },
    {
      header: columnLabels.default,
      key: 'isDefault',
      render: (sound: Sound) => (
        <SoundDefaultCell
          sound={sound}
          updatingIds={updatingIds}
          scope={scope}
          onChange={onToggleDefault}
        />
      ),
    },
  ];
}
