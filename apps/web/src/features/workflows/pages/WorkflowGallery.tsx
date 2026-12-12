import { ViewType } from '@genfeedai/contracts';
import type { CollectionViewProps } from '@genfeedai/props/ui/collection/collection.props';
import CollectionView from '@ui/collection/CollectionView';

type WorkflowGalleryProps<T> = Pick<
  CollectionViewProps<T>,
  'items' | 'isLoading' | 'emptyState' | 'skeletonCount' | 'data-testid'
> & {
  renderItem: (item: T) => React.ReactNode;
};

/** Columns follow available space, including when the inspector opens. */
export default function WorkflowGallery<T extends { id: string }>({
  renderItem,
  ...props
}: WorkflowGalleryProps<T>) {
  return (
    <CollectionView
      {...props}
      getItemKey={(item) => item.id}
      view={ViewType.GRID}
      renderListItem={renderItem}
      renderGridItem={renderItem}
      className="gap-x-4 gap-y-7 @[33rem]:grid-cols-2 @[49rem]:grid-cols-3 @[66rem]:grid-cols-4 @[84rem]:grid-cols-5"
    />
  );
}
