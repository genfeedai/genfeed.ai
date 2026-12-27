'use client';

import {
  ButtonSize,
  ButtonVariant,
  CardPadding,
  LivestreamTranscriptSource,
  Platform,
} from '@genfeedai/contracts';
import Card from '@ui/card/Card';
import { Button } from '@ui/primitives/button';
import { Checkbox } from '@ui/primitives/checkbox';
import { Input } from '@ui/primitives/input';
import { Label } from '@ui/primitives/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@ui/primitives/select';
import { Textarea } from '@ui/primitives/textarea';
import { useTranslations } from 'next-intl';
import LivestreamAccountField from './LivestreamAccountField';
import type { LivestreamFormState } from './useLivestreamChatBotPage';

type Props = {
  form: LivestreamFormState;
  isConnectingRestream?: boolean;
  isSaving: boolean;
  onConnectRestream?: () => void;
  onFormChange: (patch: Partial<LivestreamFormState>) => void;
  onSave: () => void;
  allowManual?: boolean;
};

export default function LivestreamBotConfigCard({
  form,
  isConnectingRestream = false,
  isSaving,
  onConnectRestream,
  onFormChange,
  onSave,
  allowManual,
}: Props) {
  const translateText = useTranslations('pages.livestreamBots.configCard');

  const translate = useTranslations('common.livestreamBot');
  return (
    <Card padding={CardPadding.XL}>
      <div className="grid gap-4 md:grid-cols-2">
        <Input
          label={translateText('botLabel')}
          value={form.label}
          onChange={(event) => onFormChange({ label: event.target.value })}
        />
        <Input
          label={translateText('description')}
          value={form.description}
          onChange={(event) =>
            onFormChange({ description: event.target.value })
          }
        />
        <Input
          label={translateText('scheduledCadenceMinutes')}
          type="number"
          value={String(form.scheduledCadenceMinutes)}
          onChange={(event) =>
            onFormChange({
              scheduledCadenceMinutes: Number(event.target.value || 10),
            })
          }
        />
        <Input
          label={translateText('minimumGapSeconds')}
          type="number"
          value={String(form.minimumMessageGapSeconds)}
          onChange={(event) =>
            onFormChange({
              minimumMessageGapSeconds: Number(event.target.value || 90),
            })
          }
        />
        <Input
          label={translateText('maxAutoPostsPerHour')}
          type="number"
          value={String(form.maxAutoPostsPerHour)}
          onChange={(event) =>
            onFormChange({
              maxAutoPostsPerHour: Number(event.target.value || 6),
            })
          }
        />
        <Checkbox
          checked={form.transcriptEnabled}
          label={translateText('transcriptAssistedContextEnabled')}
          className="pt-7"
          onCheckedChange={(checked) =>
            onFormChange({ transcriptEnabled: Boolean(checked) })
          }
        />
        <div className="space-y-1.5">
          <span className="text-sm font-medium text-foreground">
            {translate('contextSource.label')}
          </span>
          <Select
            value={form.transcriptSource}
            onValueChange={(value) => onFormChange({ transcriptSource: value })}
          >
            <SelectTrigger
              aria-label={translateText('livestreamContextSource')}
            >
              <SelectValue placeholder={translateText('chooseContextSource')} />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={LivestreamTranscriptSource.MANUAL}>
                {translate('contextSource.manual')}
              </SelectItem>
              <SelectItem value={LivestreamTranscriptSource.AUDIO_URL}>
                {translate('contextSource.audioUrl')}
              </SelectItem>
              <SelectItem value={LivestreamTranscriptSource.RESTREAM_CHAT}>
                {translate('contextSource.restreamChat')}
              </SelectItem>
              <SelectItem
                value={LivestreamTranscriptSource.EXTERNAL_CAPTION_WEBHOOK}
              >
                {translate('contextSource.externalCaptions')}
              </SelectItem>
            </SelectContent>
          </Select>
          <p className="text-xs text-foreground/50">
            {translate('contextSource.description')}
          </p>
        </div>
        <div className="space-y-1.5">
          <LivestreamAccountField
            platform={Platform.RESTREAM}
            allowManual={allowManual}
            value={form.restreamCredentialId}
            onChange={(value) => onFormChange({ restreamCredentialId: value })}
          />
          <p className="text-xs text-foreground/50">
            {translate('restreamAccount.description')}
          </p>
          {onConnectRestream ? (
            <Button
              label={
                isConnectingRestream
                  ? 'Connecting…'
                  : 'Connect Restream account'
              }
              size={ButtonSize.SM}
              variant={ButtonVariant.SECONDARY}
              disabled={isConnectingRestream}
              onClick={onConnectRestream}
            />
          ) : null}
        </div>
      </div>

      <div className="mt-4 grid gap-4 md:grid-cols-2">
        <Input
          label={translateText('primaryLinkLabel')}
          value={form.linkLabel}
          onChange={(event) => onFormChange({ linkLabel: event.target.value })}
        />
        <Input
          label={translateText('primaryLinkUrl')}
          value={form.linkUrl}
          onChange={(event) => onFormChange({ linkUrl: event.target.value })}
        />
        <div className="space-y-1.5">
          <Label
            htmlFor="host-prompt-template"
            className="text-sm font-medium text-foreground"
          >
            {translate('hostPromptTemplate')}
          </Label>
          <Textarea
            id="host-prompt-template"
            value={form.hostPromptTemplate}
            onChange={(event) =>
              onFormChange({ hostPromptTemplate: event.target.value })
            }
          />
        </div>
        <div className="space-y-1.5">
          <Label
            htmlFor="context-template"
            className="text-sm font-medium text-foreground"
          >
            {translate('contextTemplate')}
          </Label>
          <Textarea
            id="context-template"
            value={form.contextTemplate}
            onChange={(event) =>
              onFormChange({ contextTemplate: event.target.value })
            }
          />
        </div>
      </div>

      <div className="mt-6 flex justify-end">
        <Button
          isLoading={isSaving}
          label={translateText('saveBotConfiguration')}
          variant={ButtonVariant.DEFAULT}
          onClick={onSave}
        />
      </div>
    </Card>
  );
}
