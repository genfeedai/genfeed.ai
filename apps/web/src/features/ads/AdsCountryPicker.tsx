'use client';

import { ButtonVariant } from '@genfeedai/contracts';
import { COUNTRY_CODES } from '@genfeedai/contracts/constants/country-codes.constant';
import { META_AD_MAX_COUNTRIES } from '@genfeedai/contracts/constants/meta-special-ad-category.constant';
import { Badge } from '@ui/primitives/badge';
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
import { Check, Plus } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { useMemo } from 'react';
import type { AdsCountryPickerProps } from '@/features/ads/props/ads-create.props';

/** The countries an ad is shown in, by name in the reader's language. */
export default function AdsCountryPicker({
  id,
  onChange,
  value,
}: AdsCountryPickerProps) {
  const translate = useTranslations('pages.adsManager.create.countries');
  const locale = useLocale();
  const countries = useMemo(() => {
    const names = new Intl.DisplayNames([locale], { type: 'region' });
    return COUNTRY_CODES.map((code) => ({
      code,
      name: names.of(code) ?? code,
    })).sort((a, b) => a.name.localeCompare(b.name, locale));
  }, [locale]);
  const chosen = countries.filter(({ code }) => value.includes(code));
  const isFull = value.length >= META_AD_MAX_COUNTRIES;

  function toggle(code: string): void {
    onChange(
      value.includes(code)
        ? value.filter((item) => item !== code)
        : [...value, code],
    );
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      {chosen.map(({ code, name }) => (
        <Badge
          key={code}
          onRemove={() => toggle(code)}
          removeLabel={translate('remove', { name })}
        >
          {name}
        </Badge>
      ))}
      <Popover>
        <PopoverTrigger asChild>
          <Button
            icon={<Plus aria-hidden="true" className="size-4" />}
            id={id}
            label={translate('add')}
            variant={ButtonVariant.SECONDARY}
            withWrapper={false}
          />
        </PopoverTrigger>
        <PopoverPanelContent className="w-72 p-0">
          <Command className="bg-transparent">
            <CommandInput
              aria-label={translate('search')}
              placeholder={translate('search')}
            />
            <CommandList>
              <CommandEmpty>{translate('empty')}</CommandEmpty>
              <CommandGroup>
                {countries.map(({ code, name }) => {
                  const isChosen = value.includes(code);
                  return (
                    <CommandItem
                      aria-checked={isChosen}
                      disabled={isFull && !isChosen}
                      key={code}
                      onSelect={() => toggle(code)}
                      value={`${name} ${code}`}
                    >
                      <span
                        aria-hidden="true"
                        className="flex size-4 shrink-0 items-center justify-center"
                      >
                        {isChosen ? <Check className="size-4" /> : null}
                      </span>
                      {name}
                    </CommandItem>
                  );
                })}
              </CommandGroup>
            </CommandList>
          </Command>
        </PopoverPanelContent>
      </Popover>
    </div>
  );
}
