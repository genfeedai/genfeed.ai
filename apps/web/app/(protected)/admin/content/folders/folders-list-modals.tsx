import AutoPagination from '@ui/navigation/pagination/auto-pagination/AutoPagination';
import { useTranslations } from 'next-intl';
import { LazyModalFolder } from '@/components/lazy/modal/LazyModal';
import type { FoldersListModalsProps } from '@/features/admin/props/folders.props';

export default function FoldersListModals({
  onConfirm,
  scope,
  totals,
}: FoldersListModalsProps) {
  const translateTotal = useTranslations('ui.listTotals');

  return (
    <>
      <LazyModalFolder onConfirm={onConfirm} scope={scope} />

      <div className="mt-4">
        <AutoPagination
          showTotal
          totalLabel={translateTotal('folders', { count: totals.totalDocs })}
          totals={totals}
        />
      </div>
    </>
  );
}
