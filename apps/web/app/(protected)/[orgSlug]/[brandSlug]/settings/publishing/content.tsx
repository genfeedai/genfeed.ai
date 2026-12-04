'use client';

import { isPublishApprovalRequired } from '@genfeedai/contracts/constants';
import { TIMEZONES } from '@helpers/formatting/timezone/timezone.helper';
import { useAuthedService } from '@hooks/auth/use-authed-service/use-authed-service';
import { logger } from '@services/core/logger.service';
import { NotificationsService } from '@services/core/notifications.service';
import { BrandsService } from '@services/social/brands.service';
import Card from '@ui/card/Card';
import Container from '@ui/layout/container/Container';
import Loading from '@ui/loading/default/Loading';
import { Alert, AlertDescription, AlertTitle } from '@ui/primitives/alert';
import { Input } from '@ui/primitives/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@ui/primitives/select';
import { Switch } from '@ui/primitives/switch';
import SettingsRow from '@ui/settings/SettingsRow';
import SettingsSection from '@ui/settings/SettingsSection';
import { CalendarDays } from 'lucide-react';
import { useTranslations } from 'next-intl';
import {
  type ChangeEvent,
  type ReactNode,
  useCallback,
  useMemo,
  useState,
} from 'react';
import type {
  PublishingConfig,
  PublishingFormProps,
  PublishingFormValues,
} from '@/features/settings/props/publishing-content.props';
import { useBrandDetail } from '@/hooks/pages/use-brand-detail/use-brand-detail';

const CUSTOM_SCHEDULE_VALUE = 'custom';

/** Human cadence presets, still stored as cron on the brand config. */
const SCHEDULE_PRESETS = [
  { cron: '0 9 * * 1-5', labelKey: 'weekdaysAt9' },
  { cron: '0 9 * * *', labelKey: 'everyDayAt9' },
  { cron: '0 12 * * *', labelKey: 'everyDayAtNoon' },
  { cron: '0 18 * * *', labelKey: 'everyDayAt6Pm' },
  { cron: '0 9 * * 1', labelKey: 'mondaysAt9' },
  { cron: '0 9,18 * * *', labelKey: 'twiceDaily' },
] as const;

function resolveSchedulePresetValue(cronExpression: string): string {
  const match = SCHEDULE_PRESETS.find(
    (preset) => preset.cron === cronExpression.trim(),
  );
  return match?.cron ?? (cronExpression.trim() ? CUSTOM_SCHEDULE_VALUE : '');
}

function valuesFromConfig(
  config: PublishingConfig | undefined,
): PublishingFormValues {
  return {
    confidenceThreshold:
      config?.autoPublish?.confidenceThreshold?.toString() ?? '0.8',
    cronExpression: config?.schedule?.cronExpression ?? '',
    isAutoPublishEnabled: Boolean(config?.autoPublish?.enabled),
    isScheduleEnabled: Boolean(config?.schedule?.enabled),
    timezone: config?.schedule?.timezone ?? 'UTC',
  };
}

function isValidThreshold(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed) {
    return true;
  }
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) && parsed >= 0 && parsed <= 1;
}

function SettingsToggleRow({
  agentConfirm,
  description,
  isChecked,
  isDisabled,
  label,
  onCheckedChange,
}: {
  /** Marks the switch as one the agent never flips: a sentence on what it does. */
  agentConfirm?: string;
  description: string;
  isChecked: boolean;
  isDisabled?: boolean;
  label: string;
  onCheckedChange: (checked: boolean) => void;
}): ReactNode {
  return (
    <SettingsRow description={description} label={label}>
      <Switch
        aria-label={label}
        data-agent-confirm={agentConfirm}
        isChecked={isChecked}
        isDisabled={isDisabled}
        onChange={(event: ChangeEvent<HTMLInputElement>) => {
          onCheckedChange(event.target.checked);
        }}
      />
    </SettingsRow>
  );
}

/**
 * The brand's publishing defaults as plain rows. Every change saves as soon as
 * it is made: switches and selects at once, text fields when they lose focus.
 * A failed save puts the row back to what is stored.
 */
function PublishingForm({ brandId, config, onSaved }: PublishingFormProps) {
  const translateText = useTranslations('pages.brandPublishingSettings.page');
  const translate = useTranslations('pages.brandPublishingSettings');
  const notifications = NotificationsService.getInstance();
  const getBrandsService = useAuthedService((token: string) =>
    BrandsService.getInstance(token),
  );

  const stored = useMemo(() => valuesFromConfig(config), [config]);
  // Values saved or being saved; they fall away once the refreshed brand
  // carries them, so the rows never flicker back to the old config.
  const [pending, setPending] = useState<Partial<PublishingFormValues>>({});
  // Text typed but not yet saved (saved on blur).
  const [cronDraft, setCronDraft] = useState<string | undefined>();
  const [thresholdDraft, setThresholdDraft] = useState<string | undefined>();
  const [hasChosenCustom, setHasChosenCustom] = useState(false);
  const [isSaving, setIsSaving] = useState(false);

  const values = useMemo<PublishingFormValues>(
    () => ({ ...stored, ...pending }),
    [pending, stored],
  );
  const cronExpression = cronDraft ?? values.cronExpression;
  const confidenceThreshold = thresholdDraft ?? values.confidenceThreshold;
  const isCustomSchedule =
    hasChosenCustom ||
    resolveSchedulePresetValue(values.cronExpression) === CUSTOM_SCHEDULE_VALUE;

  // Enabling auto-publish always clears the gate, so the note reflects the
  // live toggle rather than only the last-saved config.
  const showApprovalGateNote = isPublishApprovalRequired({
    enabled: values.isAutoPublishEnabled,
    isApprovalRequired: config?.autoPublish?.isApprovalRequired,
  });

  const save = useCallback(
    async (patch: Partial<PublishingFormValues>) => {
      const next: PublishingFormValues = { ...values, ...patch };
      setPending((current) => ({ ...current, ...patch }));
      setIsSaving(true);
      try {
        const service = await getBrandsService();
        await service.updateAgentConfig(brandId, {
          autoPublish: {
            confidenceThreshold:
              next.confidenceThreshold.trim().length > 0
                ? Number(next.confidenceThreshold)
                : undefined,
            enabled: next.isAutoPublishEnabled,
            // Enabling auto-publish always turns the approval gate off. This
            // never sends `true`; re-enabling the gate happens elsewhere.
            ...(next.isAutoPublishEnabled ? { isApprovalRequired: false } : {}),
          },
          schedule: {
            cronExpression: next.cronExpression.trim() || undefined,
            enabled: next.isScheduleEnabled,
            timezone: next.timezone.trim() || 'UTC',
          },
        });
        await onSaved();
        notifications.success('Brand publishing defaults saved');
      } catch (error) {
        logger.error('Failed to save brand publishing defaults', error);
        notifications.error('Failed to save brand publishing defaults');
      } finally {
        // Saved or not, the stored config is the truth again.
        setPending({});
        setCronDraft(undefined);
        setThresholdDraft(undefined);
        setIsSaving(false);
      }
    },
    [brandId, getBrandsService, notifications, onSaved, values],
  );

  const handleCronBlur = useCallback(() => {
    if (cronDraft === undefined) {
      return;
    }
    if (cronDraft.trim() === values.cronExpression.trim()) {
      setCronDraft(undefined);
      return;
    }
    void save({ cronExpression: cronDraft });
  }, [cronDraft, save, values.cronExpression]);

  const handleThresholdBlur = useCallback(() => {
    if (thresholdDraft === undefined) {
      return;
    }
    if (thresholdDraft.trim() === values.confidenceThreshold.trim()) {
      setThresholdDraft(undefined);
      return;
    }
    if (!isValidThreshold(thresholdDraft)) {
      notifications.error(translateText('invalidConfidenceThreshold'));
      setThresholdDraft(undefined);
      return;
    }
    void save({ confidenceThreshold: thresholdDraft.trim() });
  }, [
    notifications,
    save,
    thresholdDraft,
    translateText,
    values.confidenceThreshold,
  ]);

  const scheduleSelectValue = isCustomSchedule
    ? CUSTOM_SCHEDULE_VALUE
    : resolveSchedulePresetValue(values.cronExpression) || undefined;

  const timezoneOptions = useMemo(() => {
    if (
      !values.timezone ||
      TIMEZONES.some((entry) => entry.value === values.timezone)
    ) {
      return TIMEZONES;
    }
    return [
      { label: values.timezone, offset: 0, value: values.timezone },
      ...TIMEZONES,
    ];
  }, [values.timezone]);

  return (
    <div className="flex max-w-3xl flex-col gap-10">
      <SettingsSection>
        <SettingsToggleRow
          description={translateText('generateRecurringContentForThis')}
          isChecked={values.isScheduleEnabled}
          isDisabled={isSaving}
          label={translateText('recurringSchedule')}
          onCheckedChange={(checked) => {
            void save({ isScheduleEnabled: checked });
          }}
        />

        <SettingsRow
          htmlFor="publishing-cadence"
          label={translateText('cadence')}
        >
          <Select
            disabled={isSaving || !values.isScheduleEnabled}
            value={scheduleSelectValue}
            onValueChange={(value) => {
              if (value === CUSTOM_SCHEDULE_VALUE) {
                setHasChosenCustom(true);
                if (!values.cronExpression.trim()) {
                  void save({ cronExpression: '0 9 * * 1-5' });
                }
                return;
              }
              setHasChosenCustom(false);
              void save({ cronExpression: value });
            }}
          >
            <SelectTrigger
              aria-label={translateText('cadence')}
              id="publishing-cadence"
            >
              <SelectValue placeholder={translateText('chooseWhenToRun')} />
            </SelectTrigger>
            <SelectContent>
              {SCHEDULE_PRESETS.map((preset) => (
                <SelectItem key={preset.cron} value={preset.cron}>
                  {translateText(preset.labelKey)}
                </SelectItem>
              ))}
              <SelectItem value={CUSTOM_SCHEDULE_VALUE}>
                {translateText('custom')}
              </SelectItem>
            </SelectContent>
          </Select>
        </SettingsRow>

        {isCustomSchedule ? (
          <SettingsRow
            description={translateText('advancedScheduleFormatPreferA')}
            htmlFor="publishing-custom-schedule"
            label={translateText('customSchedule')}
          >
            <Input
              aria-label={translateText('customSchedule')}
              disabled={isSaving || !values.isScheduleEnabled}
              id="publishing-custom-schedule"
              placeholder={translateText('eGWeekdaysAt9am')}
              value={cronExpression}
              onBlur={handleCronBlur}
              onChange={(event) => setCronDraft(event.target.value)}
            />
          </SettingsRow>
        ) : null}

        <SettingsRow
          htmlFor="publishing-timezone"
          label={translateText('timezone')}
        >
          <Select
            disabled={isSaving || !values.isScheduleEnabled}
            value={values.timezone || 'UTC'}
            onValueChange={(value) => {
              void save({ timezone: value });
            }}
          >
            <SelectTrigger
              aria-label={translateText('timezone')}
              id="publishing-timezone"
            >
              <SelectValue placeholder={translateText('selectTimezone')} />
            </SelectTrigger>
            <SelectContent>
              {timezoneOptions.map((entry) => (
                <SelectItem key={entry.value} value={entry.value}>
                  {entry.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </SettingsRow>

        <SettingsToggleRow
          agentConfirm="Lets approved posts publish without your review"
          description={translateText('publishApprovedOutputsAutomaticallyWhen')}
          isChecked={values.isAutoPublishEnabled}
          isDisabled={isSaving}
          label={translateText('autoPublish')}
          onCheckedChange={(checked) => {
            void save({ isAutoPublishEnabled: checked });
          }}
        />

        {showApprovalGateNote ? (
          <Alert
            data-testid="publish-approval-gate-note"
            icon={false}
            variant="info"
          >
            <AlertTitle>{translate('approvalGate.title')}</AlertTitle>
            <AlertDescription>
              {translate('approvalGate.description')}
            </AlertDescription>
          </Alert>
        ) : null}

        <SettingsRow
          description={translateText('n01ScaleHigherMeans')}
          htmlFor="confidence-threshold"
          label={translateText('confidenceThreshold')}
        >
          <Input
            aria-label={translateText('confidenceThreshold')}
            disabled={isSaving || !values.isAutoPublishEnabled}
            id="confidence-threshold"
            inputMode="decimal"
            placeholder="0.8"
            value={confidenceThreshold}
            onBlur={handleThresholdBlur}
            onChange={(event) => setThresholdDraft(event.target.value)}
          />
        </SettingsRow>
      </SettingsSection>
    </div>
  );
}

export default function BrandSettingsPublishingPage() {
  const translateText = useTranslations('pages.brandPublishingSettings.page');
  const { brand, brandId, hasBrandId, isLoading, handleRefreshBrand } =
    useBrandDetail();

  if (!hasBrandId || isLoading) {
    return (
      <Container
        icon={CalendarDays}
        label={translateText('publishingDefaults')}
      >
        <Loading isFullSize={false} />
      </Container>
    );
  }

  if (!brand) {
    return (
      <Container
        icon={CalendarDays}
        label={translateText('publishingDefaults')}
      >
        <Card>
          <p className="text-sm text-muted-foreground">
            {translateText('brandNotFound')}
          </p>
        </Card>
      </Container>
    );
  }

  return (
    <Container icon={CalendarDays} label={translateText('publishingDefaults')}>
      <PublishingForm
        brandId={brandId}
        config={brand.agentConfig as PublishingConfig | undefined}
        key={brandId}
        onSaved={handleRefreshBrand}
      />
    </Container>
  );
}
