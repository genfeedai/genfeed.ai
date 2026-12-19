import { useTranslations } from 'next-intl';

export type ElementCopyEntity =
  | 'blacklist'
  | 'camera'
  | 'cameraMovement'
  | 'fontFamily'
  | 'lens'
  | 'lighting'
  | 'mood'
  | 'preset'
  | 'scene'
  | 'sound'
  | 'style';

/**
 * Copy shared by the admin element lists (cameras, lenses, moods, …): column
 * headers, delete confirmation, notifications and the empty state, all
 * resolved from `pages.adminElements` for one element type.
 */
export function useElementCopy(entity: ElementCopyEntity) {
  const translate = useTranslations('pages.adminElements');
  const lower = translate(`entities.${entity}.lower`);
  const sentence = translate(`entities.${entity}.sentence`);
  const title = translate(`entities.${entity}.title`);
  const plural = translate(`entities.${entity}.plural`);
  const titlePlural = translate(`entities.${entity}.titlePlural`);

  return {
    columns: {
      active: translate('columns.active'),
      category: translate('columns.category'),
      default: translate('columns.default'),
      defaultValues: translate('columns.defaultValues'),
      key: translate('columns.key'),
      label: translate('columns.label'),
      model: translate('columns.model'),
      organization: translate('columns.organization'),
      undefinedCategory: translate('columns.undefinedCategory'),
    },
    confirmDelete: (label: string | undefined) => ({
      confirmLabel: translate('actions.delete'),
      label: translate('confirmDelete.title', { title }),
      message: translate('confirmDelete.message', { label: label ?? '' }),
    }),
    deleteAction: translate('actions.delete'),
    deleted: translate('notifications.deleted', { sentence }),
    deleteFailed: translate('notifications.deleteFailed', { lower }),
    emptyLabel: translate('empty', { plural }),
    loadFailed: translate('notifications.loadFailed', { plural }),
    title,
    titlePlural,
    totalLabel: (count: number) =>
      translate(`entities.${entity}.total`, { count }),
    updated: translate('notifications.updated', { sentence }),
    updateFailed: translate('notifications.updateFailed', { lower }),
  };
}
