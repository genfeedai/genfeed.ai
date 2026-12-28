'use client';

import ContentLanguagePicker from '@ui/content/language-picker/ContentLanguagePicker';
import { useLocale, useTranslations } from 'next-intl';
import AdMultiplierConnectNotice from '@/features/ad-multiplier/AdMultiplierConnectNotice';
import AdMultiplierSection from '@/features/ad-multiplier/AdMultiplierSection';
import type { AdMultiplierLanguagesFieldProps } from '@/features/ad-multiplier/props/ad-multiplier.props';

/** The languages to translate into, once an account can translate. */
export default function AdMultiplierLanguagesField({
  accounts,
  language,
  languages,
  onChange,
}: AdMultiplierLanguagesFieldProps) {
  const translate = useTranslations('pages.adMultiplier');
  const locale = useLocale();
  const languageName = language
    ? new Intl.DisplayNames([locale], { type: 'language' }).of(language)
    : undefined;
  return (
    <AdMultiplierSection title={translate('languages')}>
      {accounts && !accounts.hasHeyGen ? (
        <AdMultiplierConnectNotice>
          {translate('languagesNeedAccount', { supplier: 'HeyGen' })}
        </AdMultiplierConnectNotice>
      ) : (
        <p className="text-xs text-muted-foreground">
          {languageName
            ? translate('originalLanguage', { language: languageName })
            : translate('spokenLanguage')}
        </p>
      )}
      <ContentLanguagePicker
        ariaLabel={translate('languages')}
        excludedLanguage={language}
        isDisabled={!accounts?.hasHeyGen}
        languages={languages}
        onChange={onChange}
      />
    </AdMultiplierSection>
  );
}
