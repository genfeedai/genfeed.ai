'use client';

import {
  CONTENT_LANGUAGES,
  type ContentLanguage,
} from '@genfeedai/contracts/api-types/contracts/content-language.contract';
import { Checkbox } from '@ui/primitives/checkbox';
import { useLocale } from 'next-intl';
import { useMemo } from 'react';

export interface ContentLanguagePickerProps {
  ariaLabel: string;
  /** The language the content is already in, left out of the choices. */
  excludedLanguage?: string | null;
  isDisabled?: boolean;
  languages: readonly ContentLanguage[];
  onChange: (languages: ContentLanguage[]) => void;
}

/** The languages content can be translated into, named in the app's language. */
export default function ContentLanguagePicker({
  ariaLabel,
  excludedLanguage,
  isDisabled = false,
  languages,
  onChange,
}: ContentLanguagePickerProps) {
  const locale = useLocale();

  const options = useMemo(() => {
    const names = new Intl.DisplayNames([locale], { type: 'language' });
    return CONTENT_LANGUAGES.filter((code) => code !== excludedLanguage).map(
      (code) => ({ code, name: names.of(code) ?? code }),
    );
  }, [excludedLanguage, locale]);

  return (
    <div
      aria-label={ariaLabel}
      className="grid grid-cols-2 gap-3 text-sm"
      role="group"
    >
      {options.map(({ code, name }) => (
        <Checkbox
          isChecked={languages.includes(code)}
          isDisabled={isDisabled}
          key={code}
          label={name}
          onCheckedChange={() =>
            onChange(
              languages.includes(code)
                ? languages.filter((language) => language !== code)
                : [...languages, code],
            )
          }
        />
      ))}
    </div>
  );
}
