'use client';

import { TIMEZONES } from '@helpers/formatting/timezone/timezone.helper';
import { Input } from '@ui/primitives/input';
import { Label } from '@ui/primitives/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@ui/primitives/select';
import { useTranslations } from 'next-intl';
import { useMemo } from 'react';
import {
  CUSTOM_CADENCE_VALUE,
  DEFAULT_CUSTOM_CRON,
  resolveCadencePresetValue,
  WORKFLOW_SCHEDULE_PRESETS,
} from './schedule-cadence';

/** The cadence and timezone a schedule runs on. */
export interface ScheduleCadenceValue {
  cronExpression: string;
  isCustomCadence: boolean;
  timezone: string;
}

interface ScheduleCadenceFieldsProps {
  readonly isDisabled?: boolean;
  /** Prefix of the field ids, so two forms on one page never share them. */
  readonly idPrefix: string;
  readonly onChange: (update: Partial<ScheduleCadenceValue>) => void;
  readonly value: ScheduleCadenceValue;
}

/**
 * The cadence preset (or a custom cron) and the timezone, shared by every
 * dialog that schedules something so they read and behave the same.
 */
export function ScheduleCadenceFields({
  idPrefix,
  isDisabled = false,
  onChange,
  value,
}: ScheduleCadenceFieldsProps) {
  const translate = useTranslations('common.automation.workflows.schedule');
  const { cronExpression, isCustomCadence, timezone } = value;

  const cadenceSelectValue = isCustomCadence
    ? CUSTOM_CADENCE_VALUE
    : resolveCadencePresetValue(cronExpression) || undefined;

  const timezoneOptions = useMemo(() => {
    if (!timezone || TIMEZONES.some((entry) => entry.value === timezone)) {
      return TIMEZONES;
    }
    return [{ label: timezone, offset: 0, value: timezone }, ...TIMEZONES];
  }, [timezone]);

  return (
    <div className="grid gap-4 md:grid-cols-2">
      <div className="space-y-1.5">
        <Label className="text-foreground" htmlFor={`${idPrefix}-cadence`}>
          {translate('cadence.label')}
        </Label>
        <Select
          disabled={isDisabled}
          value={cadenceSelectValue}
          onValueChange={(selected) => {
            if (selected === CUSTOM_CADENCE_VALUE) {
              onChange(
                cronExpression.trim()
                  ? { isCustomCadence: true }
                  : {
                      cronExpression: DEFAULT_CUSTOM_CRON,
                      isCustomCadence: true,
                    },
              );
              return;
            }
            onChange({ cronExpression: selected, isCustomCadence: false });
          }}
        >
          <SelectTrigger
            aria-label={translate('cadence.label')}
            id={`${idPrefix}-cadence`}
          >
            <SelectValue placeholder={translate('cadence.placeholder')} />
          </SelectTrigger>
          <SelectContent>
            {WORKFLOW_SCHEDULE_PRESETS.map((preset) => (
              <SelectItem key={preset.cron} value={preset.cron}>
                {preset.label}
              </SelectItem>
            ))}
            <SelectItem value={CUSTOM_CADENCE_VALUE}>
              {translate('cadence.custom')}
            </SelectItem>
          </SelectContent>
        </Select>
        {isCustomCadence ? (
          <div className="space-y-1.5 pt-2">
            <Label
              className="text-xs text-muted-foreground"
              htmlFor={`${idPrefix}-custom-cron`}
            >
              {translate('custom.title')}
            </Label>
            <Input
              aria-label={translate('custom.title')}
              disabled={isDisabled}
              id={`${idPrefix}-custom-cron`}
              placeholder={translate('custom.placeholder')}
              value={cronExpression}
              onChange={(event) =>
                onChange({ cronExpression: event.target.value })
              }
            />
            <p className="text-xs leading-5 text-muted-foreground">
              {translate('custom.description')}
            </p>
          </div>
        ) : null}
      </div>

      <div className="space-y-1.5">
        <Label className="text-foreground" htmlFor={`${idPrefix}-timezone`}>
          {translate('timezone.label')}
        </Label>
        <Select
          disabled={isDisabled}
          value={timezone || 'UTC'}
          onValueChange={(selected) => onChange({ timezone: selected })}
        >
          <SelectTrigger
            aria-label={translate('timezone.label')}
            id={`${idPrefix}-timezone`}
          >
            <SelectValue placeholder={translate('timezone.placeholder')} />
          </SelectTrigger>
          <SelectContent>
            {timezoneOptions.map((entry) => (
              <SelectItem key={entry.value} value={entry.value}>
                {entry.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
    </div>
  );
}
