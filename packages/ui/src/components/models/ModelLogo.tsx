import { getBrandConfig } from '@genfeedai/contracts/constants';
import { getModelBrandIcon } from '@genfeedai/helpers/ui/icons/model-brand-icon';
import type { ModelLogoProps } from '@genfeedai/props/ui/model-logo.props';
import { Avatar } from '@ui/primitives/avatar';

const LOGO_SIZES = {
  '2xs': 'size-3',
  lg: 'size-5',
  md: 'size-4',
  sm: 'size-3.5',
  xl: 'size-8',
  xs: 'size-3.5',
} as const;

/**
 * The logo of the company that made a model, or its initials. A model's cover,
 * when passed as `src`, takes its place.
 */
export default function ModelLogo({ maker, size = 'md', src }: ModelLogoProps) {
  const brand = getBrandConfig(maker);
  const Icon = getModelBrandIcon(brand.iconKey);
  return (
    <Avatar
      aria-hidden="true"
      fallback={Icon ? <Icon className={LOGO_SIZES[size]} /> : undefined}
      name={brand.label}
      shape="square"
      size={size}
      src={src}
    />
  );
}
