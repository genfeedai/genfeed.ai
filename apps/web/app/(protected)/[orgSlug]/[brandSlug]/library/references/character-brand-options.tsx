import { BrandAvatar } from '@ui/primitives/brand-avatar';
import type { OptionSelectOption } from '@ui/primitives/option-select';
import type { CharacterBrandOption } from '@/props/characters/characters-page.props';

/** Brands and organizations look the same in every list of the dialog. */
export function toBrandOptions(
  items: readonly CharacterBrandOption[],
): OptionSelectOption[] {
  return items.map((item) => ({
    icon: (
      <BrandAvatar
        name={item.label}
        size="xs"
        src={item.logoUrl ?? undefined}
      />
    ),
    isLiteral: true,
    label: item.label,
    value: item.id,
  }));
}
