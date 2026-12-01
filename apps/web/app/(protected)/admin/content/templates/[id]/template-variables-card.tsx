import { Code } from '@genfeedai/ui';
import { Badge } from '@ui/primitives/badge';
import { Text } from '@ui/typography/text';
import { useTranslations } from 'next-intl';
import type { TemplateVariablesCardProps as Props } from '@/features/admin/props/templates.props';
import { DetailCard } from './template-detail-helpers';

export default function TemplateVariablesCard({ variables }: Props) {
  const translate = useTranslations('pages.adminTemplates');

  if (variables.length === 0) {
    return null;
  }

  return (
    <DetailCard title={translate('variablesCard.title')}>
      <div className="flex flex-col gap-4">
        {variables.map((variable) => (
          <div
            key={variable.id}
            className="border-b border-border pb-4 last:border-b-0 last:pb-0"
          >
            <div className="flex items-center gap-2 mb-2">
              <Code size="md" className="bg-background">
                {`{{${variable.name}}}`}
              </Code>
              <Badge variant="outline">{variable.type}</Badge>
              {variable.required && (
                <Badge variant="destructive">
                  {translate('variablesCard.required')}
                </Badge>
              )}
            </div>
            {variable.label && (
              <Text as="p" size="sm" weight="medium" className="mb-1">
                {variable.label}
              </Text>
            )}
            {variable.description && (
              <Text as="p" size="sm" color="subtle-70" className="mb-2">
                {variable.description}
              </Text>
            )}
            {variable.defaultValue !== undefined && (
              <Text as="p" size="xs" color="subtle-60">
                {translate('variablesCard.defaultValue')}{' '}
                <Code>{String(variable.defaultValue)}</Code>
              </Text>
            )}
            {variable.validation && (
              <Text as="div" size="xs" color="subtle-60" className="mt-2">
                {variable.validation.min !== undefined && (
                  <span>
                    {translate('variablesCard.min')} {
                      variable.validation.min
                    }{' '}
                  </span>
                )}
                {variable.validation.max !== undefined && (
                  <span>
                    {translate('variablesCard.max')} {
                      variable.validation.max
                    }{' '}
                  </span>
                )}
                {variable.validation.pattern && (
                  <span>
                    {translate('variablesCard.pattern')}{' '}
                    {variable.validation.pattern}
                  </span>
                )}
              </Text>
            )}
            {variable.options && variable.options.length > 0 && (
              <div className="mt-2">
                <Text as="p" size="xs" color="subtle-60" className="mb-1">
                  {translate('variablesCard.options')}
                </Text>
                <div className="flex flex-wrap gap-2">
                  {variable.options.map((option) => (
                    <Badge key={String(option.value)} variant="secondary">
                      {option.label} ({option.value})
                    </Badge>
                  ))}
                </div>
              </div>
            )}
          </div>
        ))}
      </div>
    </DetailCard>
  );
}
