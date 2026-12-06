'use client';

import { format } from 'date-fns';
import { useId, useState } from 'react';
import { Calendar } from './calendar';
import {
  DatePickerPopoverContent,
  DatePickerTrigger,
} from './date-picker.shared';
import {
  parseValidDate,
  resolveCalendarNavigationBounds,
} from './date-picker.utils';
import { Label } from './label';
import { Popover, PopoverTrigger } from './popover';

export interface DatepickerProps {
  id?: string;
  label?: string;
  value?: string | Date | null;
  onChange?: (date: Date | null) => void;
  minDate?: Date;
  maxDate?: Date;
  isRequired?: boolean;
  isDisabled?: boolean;
  className?: string;
  helpText?: string;
  placeholderText?: string;
  dateFormat?: string;
  showYearDropdown?: boolean;
  showMonthDropdown?: boolean;
  /** Accessible name when no visible `label` is rendered. */
  'aria-label'?: string;
  'aria-describedby'?: string;
  'aria-invalid'?: boolean | 'true' | 'false';
}

export default function Datepicker({
  id,
  label,
  value = null,
  onChange = () => {},
  minDate,
  maxDate,
  isRequired = false,
  isDisabled = false,
  className = '',
  helpText,
  placeholderText = 'Select date',
  dateFormat = 'PPP',
  showYearDropdown = true,
  showMonthDropdown = true,
  'aria-label': ariaLabel,
  'aria-describedby': ariaDescribedBy,
  'aria-invalid': ariaInvalid,
}: DatepickerProps) {
  const generatedId = useId();
  const controlId = id ?? generatedId;
  const helpTextId = helpText ? `${controlId}-help` : undefined;
  const describedBy =
    [ariaDescribedBy, helpTextId].filter(Boolean).join(' ') || undefined;

  const [open, setOpen] = useState(false);
  const selectedDate = parseValidDate(value);
  const disabledDays = [
    minDate ? { before: minDate } : null,
    maxDate ? { after: maxDate } : null,
  ].filter((matcher): matcher is { before: Date } | { after: Date } =>
    Boolean(matcher),
  );
  const { endMonth, startMonth } = resolveCalendarNavigationBounds(
    minDate,
    maxDate,
  );
  const captionLayout =
    showYearDropdown && showMonthDropdown
      ? 'dropdown'
      : showYearDropdown
        ? 'dropdown-years'
        : showMonthDropdown
          ? 'dropdown-months'
          : 'label';

  const handleOpenChange = (nextOpen: boolean) => {
    if (isDisabled && nextOpen) {
      return;
    }
    setOpen(nextOpen);
  };

  const handleSelect = (date: Date | undefined) => {
    onChange(date ?? null);
    setOpen(false);
  };

  const popover = (
    <Popover open={isDisabled ? false : open} onOpenChange={handleOpenChange}>
      <PopoverTrigger asChild>
        <DatePickerTrigger
          id={controlId}
          aria-describedby={describedBy}
          aria-invalid={ariaInvalid}
          aria-required={isRequired || undefined}
          ariaLabel={ariaLabel}
          className={className}
          disabled={isDisabled}
          displayValue={
            selectedDate ? format(selectedDate, dateFormat) : placeholderText
          }
          isPlaceholder={!selectedDate}
        />
      </PopoverTrigger>
      <DatePickerPopoverContent align="start">
        <Calendar
          mode="single"
          selected={selectedDate}
          onSelect={handleSelect}
          startMonth={startMonth}
          endMonth={endMonth}
          captionLayout={captionLayout}
          disabled={isDisabled || disabledDays}
          defaultMonth={selectedDate ?? minDate}
        />
      </DatePickerPopoverContent>
    </Popover>
  );

  if (!label && !helpText) {
    return popover;
  }

  return (
    <div className="flex w-full flex-col gap-1.5">
      {label ? (
        <Label htmlFor={controlId}>
          {label}
          {isRequired ? <span className="ml-1 text-destructive">*</span> : null}
        </Label>
      ) : null}
      {popover}
      {helpText ? (
        <p id={helpTextId} className="text-sm text-muted-foreground">
          {helpText}
        </p>
      ) : null}
    </div>
  );
}
