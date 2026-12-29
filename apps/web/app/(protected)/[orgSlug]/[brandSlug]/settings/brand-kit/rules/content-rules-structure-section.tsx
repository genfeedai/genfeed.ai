import { Label } from '@ui/primitives/label';
import SettingsSection from '@ui/settings/SettingsSection';
import { Text } from '@ui/typography/text';
import { useTranslations } from 'next-intl';
import LazyRichTextEditor from '@/components/editors/LazyRichTextEditor';
import type { HarnessStructureSectionProps } from '@/features/settings/props/content-rules.props';
import {
  harnessEditorHtmlToLines,
  harnessLinesToEditorHtml,
} from './content-rules-content.helpers';
import ContentRulesRuleList from './content-rules-rule-list';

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
  onRuleRowsChange,
}: HarnessStructureSectionProps) {
  const translate = useTranslations('pages.brandHarnessSettings');

  return (
    <SettingsSection title={translate('sections.structure')}>
      {STRUCTURE_FIELDS.map((key) => (
        <div className="space-y-2" key={key}>
          {key === 'lineRules' ? (
            <Text as="h4" size="sm" weight="medium">
              {translate(`fields.${key}.label`)}
            </Text>
          ) : (
            <Label htmlFor={`harness-structure-${key}`}>
              {translate(`fields.${key}.label`)}
            </Label>
          )}
          <p className="text-xs leading-5 text-muted-foreground">
            {translate(`fields.${key}.helper`)}
          </p>
          {key === 'lineRules' ? (
            <ContentRulesRuleList
              field={key}
              onChange={onRuleRowsChange}
              rows={draft.ruleRows.lineRules}
            />
          ) : (
            <LazyRichTextEditor
              onChange={(html) =>
                onListChange('structure', key, harnessEditorHtmlToLines(html))
              }
              toolbarMode="minimal"
              value={harnessLinesToEditorHtml(draft.structure?.[key])}
            />
          )}
        </div>
      ))}
    </SettingsSection>
  );
}
