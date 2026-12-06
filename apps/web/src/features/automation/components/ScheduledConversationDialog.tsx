'use client';

import {
  AgentType,
  ButtonVariant,
  CardGap,
  CardPadding,
  formatEnumLabel,
} from '@genfeedai/contracts';
import type { ScheduledConversation } from '@genfeedai/services/automation/scheduled-conversations.service';
import { getBrowserTimezone } from '@helpers/formatting/timezone/timezone.helper';
import { useAuthedService } from '@hooks/auth/use-authed-service/use-authed-service';
import { ScheduledConversationsService } from '@services/automation/scheduled-conversations.service';
import { logger } from '@services/core/logger.service';
import Card from '@ui/card/Card';
import { Alert } from '@ui/primitives/alert';
import { Button } from '@ui/primitives/button';
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@ui/primitives/dialog';
import { Input } from '@ui/primitives/input';
import { Label } from '@ui/primitives/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@ui/primitives/select';
import { Switch } from '@ui/primitives/switch';
import { Textarea } from '@ui/primitives/textarea';
import { MessageSquare } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useCallback, useState } from 'react';
import type { ScheduledConversationFormState } from '@/features/automation/props/scheduled.props';
import {
  ScheduleCadenceFields,
  type ScheduleCadenceValue,
} from '@/features/workflows/components/schedule/ScheduleCadenceFields';
import {
  CUSTOM_CADENCE_VALUE,
  extractScheduleErrorMessage,
  resolveCadencePresetValue,
} from '@/features/workflows/components/schedule/schedule-cadence';

interface ScheduledConversationDialogProps {
  readonly brandId?: string;
  /** The stored row when editing; absent when creating a new one. */
  readonly conversation?: ScheduledConversation;
  readonly onOpenChange: (isOpen: boolean) => void;
  readonly onSaved: () => void;
}

/** Sundays at 6:00 PM: the week-plan conversation this dialog was built for. */
const DEFAULT_CRON = '0 18 * * 0';

function toFormState(
  conversation: ScheduledConversation | undefined,
): ScheduledConversationFormState {
  const cron = conversation?.schedule?.trim() || DEFAULT_CRON;
  return {
    agentType: conversation?.agentType || AgentType.GENERAL,
    cronExpression: cron,
    isCustomCadence: resolveCadencePresetValue(cron) === CUSTOM_CADENCE_VALUE,
    isEnabled: conversation?.isEnabled ?? true,
    label: conversation?.label ?? '',
    prompt: conversation?.prompt ?? '',
    timezone: conversation?.timezone?.trim() || getBrowserTimezone(),
  };
}

/**
 * Create or edit a conversation an agent holds on a schedule, for example
 * "plan this week's content" every Sunday at 6:00 PM. Saving sends the whole
 * form; the API validates the cron in the chosen timezone before it persists.
 */
export function ScheduledConversationDialog({
  brandId,
  conversation,
  onOpenChange,
  onSaved,
}: ScheduledConversationDialogProps) {
  const translate = useTranslations('common.automation.scheduled.conversation');
  const getService = useAuthedService((token: string) =>
    ScheduledConversationsService.getInstance(token),
  );
  const [form, setForm] = useState(() => toFormState(conversation));
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const isEditing = conversation !== undefined;

  const update = useCallback(
    (changes: Partial<ScheduledConversationFormState>) => {
      setForm((current) => ({ ...current, ...changes }));
    },
    [],
  );
  const updateCadence = useCallback(
    (changes: Partial<ScheduleCadenceValue>) => update(changes),
    [update],
  );

  const handleSave = useCallback(async () => {
    const label = form.label.trim();
    const prompt = form.prompt.trim();
    const schedule = form.cronExpression.trim();
    if (!label) {
      setError(translate('errors.labelRequired'));
      return;
    }
    if (!prompt) {
      setError(translate('errors.promptRequired'));
      return;
    }
    if (!schedule) {
      setError(translate('errors.cadenceRequired'));
      return;
    }

    setIsSaving(true);
    setError(null);
    const fields = {
      agentType: form.agentType,
      isEnabled: form.isEnabled,
      label,
      prompt,
      schedule,
      timezone: form.timezone.trim() || 'UTC',
    };
    try {
      const service = await getService();
      if (conversation) {
        await service.update(conversation.id, fields);
      } else {
        await service.create({ ...fields, ...(brandId ? { brandId } : {}) });
      }
      onSaved();
      onOpenChange(false);
    } catch (cause) {
      logger.error('Failed to save scheduled conversation', { cause });
      setError(extractScheduleErrorMessage(cause, translate('errors.save')));
    } finally {
      setIsSaving(false);
    }
  }, [
    brandId,
    conversation,
    form,
    getService,
    onOpenChange,
    onSaved,
    translate,
  ]);

  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <MessageSquare className="size-4" />
            {translate(isEditing ? 'titleEdit' : 'titleCreate')}
          </DialogTitle>
          <DialogDescription>{translate('description')}</DialogDescription>
        </DialogHeader>

        <DialogBody className="flex flex-col gap-4">
          {error ? (
            <Alert size="sm" variant="destructive">
              {error}
            </Alert>
          ) : null}

          <div className="space-y-1.5">
            <Label className="text-foreground" htmlFor="scheduled-conv-label">
              {translate('label.label')}
            </Label>
            <Input
              disabled={isSaving}
              id="scheduled-conv-label"
              maxLength={120}
              placeholder={translate('label.placeholder')}
              value={form.label}
              onChange={(event) => update({ label: event.target.value })}
            />
          </div>

          <div className="space-y-1.5">
            <Label className="text-foreground" htmlFor="scheduled-conv-agent">
              {translate('agent.label')}
            </Label>
            <Select
              disabled={isSaving}
              value={form.agentType}
              onValueChange={(value) => update({ agentType: value })}
            >
              <SelectTrigger
                aria-label={translate('agent.label')}
                id="scheduled-conv-agent"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {Object.values(AgentType).map((agentType) => (
                  <SelectItem key={agentType} value={agentType}>
                    {formatEnumLabel(agentType) ?? agentType}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-1.5">
            <Label className="text-foreground" htmlFor="scheduled-conv-prompt">
              {translate('prompt.label')}
            </Label>
            <Textarea
              disabled={isSaving}
              id="scheduled-conv-prompt"
              maxLength={4000}
              placeholder={translate('prompt.placeholder')}
              rows={4}
              value={form.prompt}
              onChange={(event) => update({ prompt: event.target.value })}
            />
            <p className="text-xs leading-5 text-muted-foreground">
              {translate('prompt.description')}
            </p>
          </div>

          <ScheduleCadenceFields
            idPrefix="scheduled-conv"
            isDisabled={isSaving}
            onChange={updateCadence}
            value={form}
          />

          <Card
            padding={CardPadding.SM}
            gap={CardGap.LG}
            bodyClassName="flex-row items-start justify-between"
          >
            <div className="min-w-0 space-y-1">
              <p className="text-sm font-medium text-foreground">
                {translate('enabled.title')}
              </p>
              <p className="text-xs leading-5 text-muted-foreground">
                {translate('enabled.description')}
              </p>
            </div>
            <Switch
              aria-label={translate('enabled.title')}
              checked={form.isEnabled}
              className="mt-0.5 shrink-0"
              onCheckedChange={(checked) => update({ isEnabled: checked })}
            />
          </Card>
        </DialogBody>

        <DialogFooter>
          <Button
            isDisabled={isSaving}
            variant={ButtonVariant.SECONDARY}
            withWrapper={false}
            onClick={() => onOpenChange(false)}
          >
            {translate('actions.cancel')}
          </Button>
          <Button
            isDisabled={isSaving}
            withWrapper={false}
            onClick={() => void handleSave()}
          >
            {isSaving ? translate('actions.saving') : translate('actions.save')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
