'use client';

import { OptionSelect } from '@ui/primitives/option-select';
import { CalendarDays } from 'lucide-react';
import { useTranslations } from 'next-intl';
import type { EconomicsPeriodFilterProps } from '@/features/admin/props/economics.props';
import { ECONOMICS_PERIOD_DAYS } from './economics-report.util';

/** The reporting window, shown in the page controls as the page's date range. */
export default function EconomicsPeriodFilter({
  onChange,
  value,
}: EconomicsPeriodFilterProps) {
  const translate = useTranslations('pages.adminEconomics');

  return (
    <OptionSelect
      ariaLabel={translate('periodLabel')}
      icon={<CalendarDays />}
      isSearchable={false}
      onValueChange={onChange}
      options={ECONOMICS_PERIOD_DAYS.map((days) => ({
        label: translate('period', { days }),
        value: String(days),
      }))}
      value={value}
    />
  );
}
