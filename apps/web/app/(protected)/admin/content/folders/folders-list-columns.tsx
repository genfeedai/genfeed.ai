import type { IFolder } from '@genfeedai/contracts/interfaces';
import type { Folder } from '@models/content/folder.model';
import type { TableColumn } from '@props/ui/display/table.props';
import { Switch } from '@ui/primitives/switch';

type OnToggleActive = (folder: IFolder) => void;

interface FoldersColumnLabels {
  active: string;
  brand: string;
  label: string;
}

export function buildFoldersColumns(
  onToggleActive: OnToggleActive,
  labels: FoldersColumnLabels,
): TableColumn<Folder>[] {
  return [
    {
      header: labels.label,
      key: 'label',
      sortable: true,
      render: (folder: Folder) => folder.label || '-',
      subtext: (folder: Folder) => folder.description,
    },
    {
      header: labels.brand,
      key: 'brand',
      render: (folder: Folder) => folder.brand?.label || '-',
    },
    {
      header: labels.active,
      key: 'isActive',
      sortable: true,
      render: (folder: IFolder) => (
        <Switch
          isChecked={folder.isActive !== false}
          onChange={() => onToggleActive(folder)}
        />
      ),
    },
  ];
}
