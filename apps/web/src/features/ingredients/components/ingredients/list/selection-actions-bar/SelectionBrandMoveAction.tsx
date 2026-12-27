'use client';

import { useBrand } from '@contexts/user/brand-context/brand-context';
import { ButtonVariant } from '@genfeedai/contracts';
import { LIBRARY_BULK_MOVE_LIMIT } from '@genfeedai/contracts/constants';
import { NotificationsService } from '@services/core/notifications.service';
import { Button } from '@ui/primitives/button';
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from '@ui/primitives/command';
import {
  Popover,
  PopoverPanelContent,
  PopoverTrigger,
} from '@ui/primitives/popover';
import { ArrowRightLeft, Check } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { useLibraryBrandMove } from '@/features/library/hooks/use-library-brand-move';
import type {
  LibraryBrandMoveTarget as BrandMoveTarget,
  SelectionBrandMoveActionProps,
} from '@/features/library/props/library-brand-move.props';

/**
 * Move every selected asset to another brand, of this organization or of
 * another one the member belongs to (#13016). The picker lists the brands by
 * organization; picking one asks to confirm, since a folder or tag the target
 * brand cannot see is let go. Assets a post uses stay where they are.
 */
export default function SelectionBrandMoveAction({
  onMoved,
  selectedIngredients,
}: SelectionBrandMoveActionProps) {
  const translate = useTranslations('pages.library.brandMove');
  const { brandId: currentBrandId } = useBrand();
  const [isOpen, setIsOpen] = useState(false);
  const [pending, setPending] = useState<BrandMoveTarget | null>(null);
  const {
    hasTargetsError,
    isLoadingTargets,
    isMoving,
    loadTargets,
    moveToBrand,
    organizations,
  } = useLibraryBrandMove();

  const count = selectedIngredients.length;
  const isOverLimit = count > LIBRARY_BULK_MOVE_LIMIT;
  const hasManyOrganizations = organizations.length > 1;

  const destinationOf = ({ brand, organization }: BrandMoveTarget): string =>
    hasManyOrganizations
      ? `${brand.label} (${organization.label})`
      : brand.label;

  const handleOpenChange = (isNextOpen: boolean): void => {
    setIsOpen(isNextOpen);
    setPending(null);
    if (isNextOpen) {
      void loadTargets();
    }
  };

  const handleConfirm = async (target: BrandMoveTarget): Promise<void> => {
    setIsOpen(false);
    setPending(null);
    const destination = destinationOf(target);
    const result = await moveToBrand(
      selectedIngredients.map((ingredient) => ingredient.id),
      target.brand.id,
    );
    const notifications = NotificationsService.getInstance();
    if (!result) {
      notifications.error(translate('failed'));
      return;
    }
    const moved = result.moved.length;
    const refused = result.refused.length;
    if (refused > 0) {
      notifications.error(
        translate('partial', { destination, moved, refused }),
      );
    } else {
      notifications.success(translate('moved', { count: moved, destination }));
    }
    if (moved > 0) {
      onMoved?.();
    }
  };

  const renderPicker = () => {
    if (isLoadingTargets) {
      return (
        <div className="px-3 py-4 text-sm text-foreground/60" role="status">
          {translate('loading')}
        </div>
      );
    }
    if (hasTargetsError) {
      return (
        <div className="px-3 py-4 text-sm text-foreground/60" role="alert">
          {translate('loadFailed')}
        </div>
      );
    }
    if (organizations.length === 0) {
      return (
        <div className="px-3 py-4 text-sm text-foreground/60" role="status">
          {translate('noTargets')}
        </div>
      );
    }
    return (
      <>
        <CommandEmpty>{translate('noMatch')}</CommandEmpty>
        {organizations.map((organization) => (
          <CommandGroup heading={organization.label} key={organization.id}>
            {organization.brands.map((brand) => (
              <CommandItem
                disabled={isMoving}
                key={brand.id}
                keywords={[brand.label, organization.label]}
                onSelect={() => setPending({ brand, organization })}
                value={`${brand.label} ${organization.label} ${brand.id}`}
              >
                <span
                  aria-hidden="true"
                  className="flex size-4 shrink-0 items-center justify-center"
                >
                  {brand.id === currentBrandId ? (
                    <Check className="size-4" />
                  ) : null}
                </span>
                <span className="truncate">{brand.label}</span>
              </CommandItem>
            ))}
          </CommandGroup>
        ))}
      </>
    );
  };

  return (
    <Popover onOpenChange={handleOpenChange} open={isOpen}>
      <PopoverTrigger asChild>
        <Button
          isDisabled={isOverLimit || count === 0}
          isLoading={isMoving}
          label={
            <>
              <ArrowRightLeft /> {translate('action')}
            </>
          }
          tooltip={
            isOverLimit
              ? translate('overLimit', { limit: LIBRARY_BULK_MOVE_LIMIT })
              : translate('moveSelected', { count })
          }
          variant={ButtonVariant.SECONDARY}
        />
      </PopoverTrigger>
      <PopoverPanelContent className="w-80 p-0">
        {pending ? (
          <div className="flex flex-col gap-3 p-3">
            <p className="text-sm">
              {translate('confirmTitle', {
                count,
                destination: destinationOf(pending),
              })}
            </p>
            <p className="text-xs text-foreground/60">
              {translate('confirmDetail')}
            </p>
            <div className="flex justify-end gap-2">
              <Button
                label={translate('cancel')}
                onClick={() => setPending(null)}
                variant={ButtonVariant.GHOST}
              />
              <Button
                label={translate('confirm')}
                onClick={() => {
                  void handleConfirm(pending);
                }}
                variant={ButtonVariant.DEFAULT}
              />
            </div>
          </div>
        ) : (
          <Command className="bg-transparent">
            <CommandInput
              aria-label={translate('searchLabel')}
              placeholder={translate('searchPlaceholder')}
            />
            <CommandList>{renderPicker()}</CommandList>
          </Command>
        )}
      </PopoverPanelContent>
    </Popover>
  );
}
