import { Label } from '@ui/primitives/label';
import SettingsSection from '@ui/settings/SettingsSection';
import { useTranslations } from 'next-intl';
import LazyRichTextEditor from '@/components/editors/LazyRichTextEditor';
import type { HarnessStructureSectionProps } from '@/features/settings/props/content-rules.props';
import {
  harnessEditorHtmlToLines,
  harnessLinesToEditorHtml,
} from './content-rules-content.helpers';

const STRUCTURE_FIELDS = [
  'shortFormSkeleton',
  'longFormSkeleton',
  'lineRules',
  'transitions',
  'endings',
] as const;

export default function ContentRulesStructureSection({
  draft,
  onListChange,
}: HarnessStructureSectionProps) {
  const translate = useTranslations('pages.brandHarnessSettings');

  return (
    <SettingsSection title={translate('sections.structure')}>
      {STRUCTURE_FIELDS.map((key) => (
        <div className="space-y-2" key={key}>
          <Label htmlFor={`harness-structure-${key}`}>
            {translate(`fields.${key}.label`)}
          </Label>
          <p className="text-xs leading-5 text-muted-foreground">
            {translate(`fields.${key}.helper`)}
          </p>
          <LazyRichTextEditor
            onChange={(html) =>
              onListChange('structure', key, harnessEditorHtmlToLines(html))
            }
            toolbarMode="minimal"
            value={harnessLinesToEditorHtml(draft.structure?.[key])}
          />
        </div>
      ))}
    </SettingsSection>
  );
}
