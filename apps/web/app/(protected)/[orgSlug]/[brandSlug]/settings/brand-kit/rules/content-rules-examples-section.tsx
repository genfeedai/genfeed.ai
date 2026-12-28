import { Label } from '@ui/primitives/label';
import SettingsSection from '@ui/settings/SettingsSection';
import { Text } from '@ui/typography/text';
import { useTranslations } from 'next-intl';
import LazyRichTextEditor from '@/components/editors/LazyRichTextEditor';
import type { HarnessExamplesSectionProps } from '@/features/settings/props/content-rules.props';
import {
  harnessEditorHtmlToLines,
  harnessLinesToEditorHtml,
} from './content-rules-content.helpers';
import ContentRulesRuleList from './content-rules-rule-list';

export default function ContentRulesExamplesSection({
  draft,
  onListChange,
  onRuleRowsChange,
}: HarnessExamplesSectionProps) {
  const translate = useTranslations('pages.brandHarnessSettings');

  return (
    <SettingsSection title={translate('sections.examples')}>
      <div className="space-y-2">
        <Label htmlFor="harness-good">{translate('fields.good.label')}</Label>
        <p className="text-xs leading-5 text-muted-foreground">
          {translate('fields.good.helper')}
        </p>
        <LazyRichTextEditor
          onChange={(html) =>
            onListChange('examples', 'good', harnessEditorHtmlToLines(html))
          }
          toolbarMode="minimal"
          value={harnessLinesToEditorHtml(draft.examples?.good)}
        />
      </div>

      <div className="space-y-2">
        <Label htmlFor="harness-avoid">{translate('fields.avoid.label')}</Label>
        <p className="text-xs leading-5 text-muted-foreground">
          {translate('fields.avoid.helper')}
        </p>
        <LazyRichTextEditor
          onChange={(html) =>
            onListChange('examples', 'avoid', harnessEditorHtmlToLines(html))
          }
          toolbarMode="minimal"
          value={harnessLinesToEditorHtml(draft.examples?.avoid)}
        />
      </div>

      <div className="space-y-2">
        <Text as="h4" size="sm" weight="medium">
          {translate('fields.guardrails.label')}
        </Text>
        <p className="text-xs leading-5 text-muted-foreground">
          {translate('fields.guardrails.helper')}
        </p>
        <ContentRulesRuleList
          field="guardrails"
          onChange={onRuleRowsChange}
          rows={draft.ruleRows.guardrails}
        />
      </div>
    </SettingsSection>
  );
}
