import {
  extractMakerFromKey,
  getBrandConfig,
} from '@genfeedai/contracts/constants';
import { modelCoverUrl } from '@genfeedai/helpers/media/model-cover/model-cover.helper';
import { getModelBrandIcon } from '@genfeedai/helpers/ui/icons/model-brand-icon';
import {
  getModelCategoryIcon,
  getModelCategoryLabel,
} from '@genfeedai/helpers/ui/icons/model-category-icon';
import { getModelProviderLabel } from '@genfeedai/helpers/ui/model-badge.helper';
import type { ModelAvatarProps } from '@genfeedai/props/ui/model-avatar.props';
import { Avatar } from '@ui/primitives/avatar';

export default function ModelAvatar({
  model,
  className,
  testId,
  isCategoryVisible = true,
  isCoverVisible = true,
  isProviderVisible = true,
}: ModelAvatarProps) {
  const brand = getBrandConfig(extractMakerFromKey(model.key ?? 'model'));
  const isInfrastructureBrand = ['Fal', 'Replicate', 'Genfeed'].includes(
    brand.label,
  );
  const ProviderIcon = getModelBrandIcon(
    isProviderVisible
      ? model.provider
      : isInfrastructureBrand
        ? undefined
        : brand.iconKey,
  );
  const CategoryIcon = getModelCategoryIcon(model.category, model);
  const providerLabel = isProviderVisible
    ? getModelProviderLabel(model.provider)
    : isInfrastructureBrand
      ? 'Model'
      : brand.label;
  const categoryLabel = getModelCategoryLabel(model.category, model);

  return (
    <Avatar
      aria-label={providerLabel}
      badge={
        isCategoryVisible ? (
          <CategoryIcon aria-label={categoryLabel} role="img" />
        ) : undefined
      }
      className={className}
      data-testid={testId}
      fallback={ProviderIcon ? <ProviderIcon className="size-4" /> : undefined}
      name={providerLabel}
      role="img"
      shape="square"
      size="md"
      src={isCoverVisible ? modelCoverUrl(model.key) : undefined}
      title={`${providerLabel} · ${categoryLabel}`}
    />
  );
}
