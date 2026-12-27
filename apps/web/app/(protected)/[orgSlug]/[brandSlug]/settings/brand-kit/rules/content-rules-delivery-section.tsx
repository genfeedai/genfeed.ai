import { Input } from '@ui/primitives/input';
import { Label } from '@ui/primitives/label';
import SettingsSection from '@ui/settings/SettingsSection';
import { useTranslations } from 'next-intl';
import LazyRichTextEditor from '@/components/editors/LazyRichTextEditor';
import type { HarnessDeliverySectionProps } from '@/features/settings/props/content-rules.props';
import {
  harnessEditorHtmlToLines,
  harnessLinesToEditorHtml,
} from './content-rules-content.helpers';

const DELIVERY_SCALAR_FIELDS = [
  'tone',
  'style',
  'stance',
  'aggression',
  'sarcasm',
] as const;

export default function ContentRulesDeliverySection({
  voice,
  onVoiceChange,
  splitLines,
}: HarnessDeliverySectionProps) {
  const translate = useTranslations('pages.brandHarnessSettings');

  return (
    <SettingsSection title={translate('sections.delivery')}>
      {DELIVERY_SCALAR_FIELDS.map((key) => (
        <div className="space-y-2" key={key}>
          <Label htmlFor={`harness-${key}`}>
            {translate(`fields.${key}.label`)}
          </Label>
          <p className="text-xs leading-5 text-muted-foreground">
            {translate(`fields.${key}.helper`)}
          </p>
          <Input
            id={`harness-${key}`}
            onChange={(event) => onVoiceChange(key, event.target.value)}
            value={(voice?.[key] as string | undefined) ?? ''}
          />
        </div>
      ))}

      <div className="space-y-2">
        <Label htmlFor="harness-vocabulary">
          {translate('fields.vocabulary.label')}
        </Label>
        <p className="text-xs leading-5 text-muted-foreground">
          {translate('fields.vocabulary.helper')}
        </p>
        <LazyRichTextEditor
          onChange={(html) =>
            onVoiceChange(
              'vocabulary',
              splitLines(harnessEditorHtmlToLines(html)),
            )
          }
          toolbarMode="minimal"
          value={harnessLinesToEditorHtml(voice?.vocabulary)}
        />
      </div>

      <div className="space-y-2">
        <Label htmlFor="harness-banned">
          {translate('fields.bannedPhrases.label')}
        </Label>
        <p className="text-xs leading-5 text-muted-foreground">
          {translate('fields.bannedPhrases.helper')}
        </p>
        <LazyRichTextEditor
          onChange={(html) =>
            onVoiceChange(
              'bannedPhrases',
              splitLines(harnessEditorHtmlToLines(html)),
            )
          }
          toolbarMode="minimal"
          value={harnessLinesToEditorHtml(voice?.bannedPhrases)}
        />
      </div>
    </SettingsSection>
  );
}
