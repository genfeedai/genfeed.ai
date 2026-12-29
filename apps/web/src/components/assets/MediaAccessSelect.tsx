'use client';

import { AssetScope } from '@genfeedai/contracts';
import { OptionSelect } from '@ui/primitives/option-select';
import { Building2, Globe, Lock, Users } from 'lucide-react';
import { useTranslations } from 'next-intl';

const ACCESS_ICONS = {
  [AssetScope.USER]: <Lock className="size-4" />,
  [AssetScope.BRAND]: <Users className="size-4" />,
  [AssetScope.ORGANIZATION]: <Building2 className="size-4" />,
  [AssetScope.PUBLIC]: <Globe className="size-4" />,
};

const CHOICES = [AssetScope.BRAND, AssetScope.USER];

interface MediaAccessSelectProps {
  className?: string;
  isDisabled?: boolean;
  onChange: (scope: AssetScope) => void;
  value: AssetScope;
}

/**
 * Who can see a picture or video: everyone on its brand, or only its creator.
 * Wider access set elsewhere is shown as it is, never offered here.
 */
export default function MediaAccessSelect({
  className,
  isDisabled,
  onChange,
  value,
}: MediaAccessSelectProps) {
  const translate = useTranslations('ui.mediaAccess');
  const choices = CHOICES.includes(value) ? CHOICES : [value, ...CHOICES];

  return (
    <OptionSelect
      ariaLabel={translate('label')}
      className={className}
      isDisabled={isDisabled}
      onValueChange={(next) => onChange(next as AssetScope)}
      options={choices.map((scope) => ({
        icon: ACCESS_ICONS[scope],
        label: translate(`options.${scope}`),
        value: scope,
      }))}
      value={value}
    />
  );
}
