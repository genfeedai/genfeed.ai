import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import { Button } from '@ui/primitives/button';
import { useTranslations } from 'next-intl';
import type { WorkflowTemplateLoadErrorProps } from '@/features/workflows/props/workflow-templates-page.props';

const SOURCE_ERROR_KEYS = {
  featured: 'errors.loadFeatured',
  systemCatalog: 'errors.loadCatalog',
  templates: 'errors.loadTemplates',
} as const;

/** Names what did not load and retries only that. */
export default function WorkflowTemplateLoadError({
  onRetry,
  sources,
}: WorkflowTemplateLoadErrorProps) {
  const translate = useTranslations('pages.workflows.templates');
  const [source] = sources;

  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <span>
        {translate(
          sources.length === 1 && source
            ? SOURCE_ERROR_KEYS[source]
            : 'errors.load',
        )}
      </span>
      <Button
        variant={ButtonVariant.SECONDARY}
        size={ButtonSize.SM}
        onClick={() => onRetry(sources)}
      >
        {translate('retry')}
      </Button>
    </div>
  );
}
