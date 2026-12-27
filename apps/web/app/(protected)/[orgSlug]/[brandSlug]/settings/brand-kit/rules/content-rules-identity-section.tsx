import { Input } from '@ui/primitives/input';
import { Label } from '@ui/primitives/label';
import SettingsSection from '@ui/settings/SettingsSection';
import { useTranslations } from 'next-intl';
import LazyRichTextEditor from '@/components/editors/LazyRichTextEditor';
import type { HarnessIdentitySectionProps } from '@/features/settings/props/content-rules.props';
import {
  harnessEditorHtmlToLines,
  harnessLinesToEditorHtml,
} from './content-rules-content.helpers';

export default function ContentRulesIdentitySection({
  draft,
  onDraftChange,
  splitLines,
}: HarnessIdentitySectionProps) {
  const translate = useTranslations('pages.brandHarnessSettings');

  return (
    <SettingsSection title={translate('sections.identity')}>
      <div className="space-y-2">
        <Label htmlFor="harness-label">{translate('fields.label.label')}</Label>
        <p className="text-xs leading-5 text-muted-foreground">
          {translate('fields.label.helper')}
        </p>
        <Input
          id="harness-label"
          onChange={(event) => onDraftChange('label', event.target.value)}
          value={draft.label}
        />
      </div>

      <div className="space-y-2">
        <Label htmlFor="harness-scope">{translate('fields.scope.label')}</Label>
        <p className="text-xs leading-5 text-muted-foreground">
          {translate('fields.scope.helper')}
        </p>
        <Input disabled id="harness-scope" value={draft.scope ?? 'brand'} />
      </div>

      <div className="space-y-2">
        <Label htmlFor="harness-description">
          {translate('fields.description.label')}
        </Label>
        <p className="text-xs leading-5 text-muted-foreground">
          {translate('fields.description.helper')}
        </p>
        <Input
          id="harness-description"
          onChange={(event) => onDraftChange('description', event.target.value)}
          value={draft.description ?? ''}
        />
      </div>

      <div className="space-y-2">
        <Label htmlFor="harness-platforms">
          {translate('fields.platforms.label')}
        </Label>
        <p className="text-xs leading-5 text-muted-foreground">
          {translate('fields.platforms.helper')}
        </p>
        <LazyRichTextEditor
          onChange={(html) =>
            onDraftChange(
              'platforms',
              splitLines(harnessEditorHtmlToLines(html)),
            )
          }
          toolbarMode="minimal"
          value={harnessLinesToEditorHtml(draft.platforms)}
        />
      </div>

      <div className="space-y-2">
        <Label htmlFor="harness-audience">
          {translate('fields.audience.label')}
        </Label>
        <p className="text-xs leading-5 text-muted-foreground">
          {translate('fields.audience.helper')}
        </p>
        <LazyRichTextEditor
          onChange={(html) =>
            onDraftChange(
              'audience',
              splitLines(harnessEditorHtmlToLines(html)),
            )
          }
          toolbarMode="minimal"
          value={harnessLinesToEditorHtml(draft.audience)}
        />
      </div>
    </SettingsSection>
  );
}
