import {
  ButtonSize,
  ButtonVariant,
  CadenceGenerateLanding,
  PostCategory,
} from '@genfeedai/contracts';
import { useResetOnChange } from '@hooks/utils/use-reset-on-change/use-reset-on-change';
import { Button } from '@ui/primitives/button';
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@ui/primitives/dialog';
import { FormRow } from '@ui/primitives/form';
import { Input } from '@ui/primitives/input';
import { SelectField } from '@ui/primitives/select';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import type { CadenceFormSheetProps } from '@/features/posts/props/cadence-form-sheet.props';

const CADENCE_FORMATS = [
  PostCategory.ARTICLE,
  PostCategory.IMAGE,
  PostCategory.POST,
  PostCategory.REEL,
  PostCategory.STORY,
  PostCategory.TEXT,
  PostCategory.VIDEO,
] as const;

function todayIsoDate(): string {
  return new Date().toISOString().slice(0, 10);
}

function plusDaysIsoDate(days: number): string {
  const date = new Date();
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function minutesFromTime(value: string, fallback: number): number {
  const [hours, minutes] = value.split(':').map(Number);
  if (!Number.isFinite(hours) || !Number.isFinite(minutes)) {
    return fallback;
  }
  return hours * 60 + minutes;
}

function timeFromMinutes(minutes: number): string {
  const hours = Math.floor(minutes / 60);
  const remainder = minutes % 60;
  return `${String(hours).padStart(2, '0')}:${String(remainder).padStart(2, '0')}`;
}

function isoDate(value: string): string {
  return value.slice(0, 10);
}

function cadenceFormValues(cadence: CadenceFormSheetProps['cadence']) {
  if (!cadence) {
    return {
      brief: '',
      endDate: plusDaysIsoDate(14),
      format: PostCategory.REEL as PostCategory,
      generateLanding: CadenceGenerateLanding.DRAFT,
      intervalHours: '2',
      startDate: todayIsoDate(),
      windowEnd: '22:00',
      windowStart: '08:00',
    };
  }
  return {
    brief: cadence.brief ?? '',
    endDate: cadence.endsAt ? isoDate(cadence.endsAt) : plusDaysIsoDate(14),
    format: cadence.format,
    generateLanding: cadence.generateLanding,
    intervalHours: String(Math.max(1, cadence.intervalMinutes / 60)),
    startDate: isoDate(cadence.startsAt),
    windowEnd: timeFromMinutes(cadence.windowEndMinute),
    windowStart: timeFromMinutes(cadence.windowStartMinute),
  };
}

export default function CadenceFormSheet({
  brandId,
  cadence,
  credentialId,
  isOpen,
  isPending,
  onClose,
  onDelete,
  onSubmit,
}: CadenceFormSheetProps): React.JSX.Element {
  const translate = useTranslations('pages.publishing.calendar');
  const initial = cadenceFormValues(cadence);
  const [brief, setBrief] = useState(initial.brief);
  const [endDate, setEndDate] = useState(initial.endDate);
  const [format, setFormat] = useState<PostCategory>(initial.format);
  const [generateLanding, setGenerateLanding] = useState(
    initial.generateLanding,
  );
  const [intervalHours, setIntervalHours] = useState(initial.intervalHours);
  const [startDate, setStartDate] = useState(initial.startDate);
  const [windowEnd, setWindowEnd] = useState(initial.windowEnd);
  const [windowStart, setWindowStart] = useState(initial.windowStart);
  const isEditing = Boolean(cadence);

  // Opening the sheet, or switching cadence, restarts the form from it.
  useResetOnChange([cadence?.id, isOpen], () => {
    if (!isOpen) {
      return;
    }
    setBrief(initial.brief);
    setEndDate(initial.endDate);
    setFormat(initial.format);
    setGenerateLanding(initial.generateLanding);
    setIntervalHours(initial.intervalHours);
    setStartDate(initial.startDate);
    setWindowEnd(initial.windowEnd);
    setWindowStart(initial.windowStart);
  });

  return (
    <Dialog
      open={isOpen}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) {
          onClose();
        }
      }}
    >
      <DialogContent size="lg">
        <DialogHeader>
          <DialogTitle>
            {isEditing ? translate('editCadence') : translate('newCadence')}
          </DialogTitle>
          <DialogDescription>{translate('description')}</DialogDescription>
        </DialogHeader>
        <DialogBody className="space-y-4">
          <FormRow>
            <SelectField
              label="Format"
              name="cadence-format"
              onChange={(event) =>
                setFormat(event.target.value as PostCategory)
              }
              value={format}
            >
              {CADENCE_FORMATS.map((value) => (
                <option key={value} value={value}>
                  {value}
                </option>
              ))}
            </SelectField>
            <SelectField
              label="On generate"
              name="cadence-landing"
              onChange={(event) =>
                setGenerateLanding(event.target.value as CadenceGenerateLanding)
              }
              value={generateLanding}
            >
              <option value={CadenceGenerateLanding.DRAFT}>
                {translate('landingDraft')}
              </option>
              <option value={CadenceGenerateLanding.SCHEDULED}>
                {translate('landingScheduled')}
              </option>
            </SelectField>
          </FormRow>
          <Input
            label="Every (hours)"
            name="interval-hours"
            onChange={(event) => setIntervalHours(event.target.value)}
            type="number"
            value={intervalHours}
          />
          <FormRow>
            <Input
              label="Window start"
              name="window-start"
              onChange={(event) => setWindowStart(event.target.value)}
              type="time"
              value={windowStart}
            />
            <Input
              label="Window end"
              name="window-end"
              onChange={(event) => setWindowEnd(event.target.value)}
              type="time"
              value={windowEnd}
            />
          </FormRow>
          <FormRow>
            <Input
              label="Starts"
              name="starts-at"
              onChange={(event) => setStartDate(event.target.value)}
              type="date"
              value={startDate}
            />
            <Input
              label="Ends"
              name="ends-at"
              onChange={(event) => setEndDate(event.target.value)}
              type="date"
              value={endDate}
            />
          </FormRow>
          <Input
            label="Brief"
            name="cadence-brief"
            onChange={(event) => setBrief(event.target.value)}
            placeholder="YouTube Short about the brand"
            value={brief}
          />
          <div className="flex flex-wrap gap-2">
            <Button
              isDisabled={isPending || !credentialId}
              onClick={() => {
                const hours = Number(intervalHours);
                onSubmit({
                  brief: brief || undefined,
                  brandId,
                  credentialId,
                  endsAt: `${endDate}T23:59:59.000Z`,
                  format,
                  generateLanding,
                  intervalMinutes: Number.isFinite(hours)
                    ? Math.max(15, hours * 60)
                    : 120,
                  startsAt: `${startDate}T00:00:00.000Z`,
                  windowEndMinute: minutesFromTime(windowEnd, 22 * 60),
                  windowStartMinute: minutesFromTime(windowStart, 8 * 60),
                });
              }}
              size={ButtonSize.SM}
            >
              {isEditing ? translate('saveChanges') : translate('saveCadence')}
            </Button>
            {isEditing && onDelete ? (
              <Button
                isDisabled={isPending}
                onClick={onDelete}
                size={ButtonSize.SM}
                variant={ButtonVariant.DESTRUCTIVE}
              >
                {translate('deleteCadence')}
              </Button>
            ) : null}
          </div>
        </DialogBody>
      </DialogContent>
    </Dialog>
  );
}
