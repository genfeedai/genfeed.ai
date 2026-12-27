import { Label } from '@ui/primitives/label';
import SettingsSection from '@ui/settings/SettingsSection';
import { useTranslations } from 'next-intl';
import LazyRichTextEditor from '@/components/editors/LazyRichTextEditor';
import type { HarnessThesisSectionProps } from '@/features/settings/props/content-rules.props';
import {
  harnessEditorHtmlToLines,
  harnessLinesToEditorHtml,
} from './content-rules-content.helpers';

const THESIS_FIELDS = ['beliefs', 'enemies', 'offers', 'proofPoints'] as const;

export default function ContentRulesThesisSection({
  draft,
  onListChange,
}: HarnessThesisSectionProps) {
  const translate = useTranslations('pages.brandHarnessSettings');

  return (
    <SettingsSection title={translate('sections.thesis')}>
      {THESIS_FIELDS.map((key) => (
        <div className="space-y-2" key={key}>
          <Label htmlFor={`harness-thesis-${key}`}>
            {translate(`fields.${key}.label`)}
          </Label>
          <p className="text-xs leading-5 text-muted-foreground">
            {translate(`fields.${key}.helper`)}
          </p>
          <LazyRichTextEditor
            onChange={(html) =>
              onListChange('thesis', key, harnessEditorHtmlToLines(html))
            }
            toolbarMode="minimal"
            value={harnessLinesToEditorHtml(draft.thesis?.[key])}
          />
        </div>
      ))}
    </SettingsSection>
  );
}
