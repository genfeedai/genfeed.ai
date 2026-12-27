import { Label } from '@ui/primitives/label';
import SettingsSection from '@ui/settings/SettingsSection';
import { useTranslations } from 'next-intl';
import LazyRichTextEditor from '@/components/editors/LazyRichTextEditor';
import type { HarnessExamplesSectionProps } from '@/features/settings/props/content-rules.props';
import {
  harnessEditorHtmlToLines,
  harnessLinesToEditorHtml,
} from './content-rules-content.helpers';

export default function ContentRulesExamplesSection({
  draft,
  onListChange,
  onDraftChange,
  splitLines,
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
        <Label htmlFor="harness-guardrails">
          {translate('fields.guardrails.label')}
        </Label>
        <p className="text-xs leading-5 text-muted-foreground">
          {translate('fields.guardrails.helper')}
        </p>
        <LazyRichTextEditor
          onChange={(html) =>
            onDraftChange(
              'guardrails',
              splitLines(harnessEditorHtmlToLines(html)),
            )
          }
          toolbarMode="minimal"
          value={harnessLinesToEditorHtml(draft.guardrails)}
        />
      </div>
    </SettingsSection>
  );
}
