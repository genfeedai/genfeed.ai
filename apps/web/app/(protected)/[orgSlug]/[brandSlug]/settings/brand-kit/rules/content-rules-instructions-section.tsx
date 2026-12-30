import { Label } from '@ui/primitives/label';
import SettingsSection from '@ui/settings/SettingsSection';
import { useTranslations } from 'next-intl';
import LazyRichTextEditor from '@/components/editors/LazyRichTextEditor';
import type { HarnessInstructionsSectionProps } from '@/features/settings/props/content-rules.props';
import {
  harnessEditorHtmlToLines,
  harnessLinesToEditorHtml,
} from './content-rules-content.helpers';

const INSTRUCTION_FIELDS = [
  'systemDirectives',
  'styleDirectives',
  'evaluationCriteria',
] as const;

export default function ContentRulesInstructionsSection({
  draft,
  onListChange,
}: HarnessInstructionsSectionProps) {
  const translate = useTranslations('pages.brandHarnessSettings');

  return (
    <SettingsSection title={translate('sections.instructions')}>
      {INSTRUCTION_FIELDS.map((key) => (
        <div className="space-y-2" key={key}>
          <Label htmlFor={`harness-rules-${key}`}>
            {translate(`fields.${key}.label`)}
          </Label>
          <p className="text-xs leading-5 text-muted-foreground">
            {translate(`fields.${key}.helper`)}
          </p>
          <LazyRichTextEditor
            onChange={(html) =>
              onListChange('rules', key, harnessEditorHtmlToLines(html))
            }
            toolbarMode="minimal"
            value={harnessLinesToEditorHtml(draft.rules?.[key])}
          />
        </div>
      ))}
    </SettingsSection>
  );
}
