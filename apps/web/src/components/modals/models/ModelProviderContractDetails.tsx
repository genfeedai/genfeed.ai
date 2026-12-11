'use client';

import { ButtonVariant, CardPadding, CardVariant } from '@genfeedai/contracts';
import type {
  IModelProviderContractSnapshot,
  IModelProviderContracts,
} from '@genfeedai/contracts/interfaces';
import {
  classifyProviderInputFields,
  type ProviderInputFieldKind,
} from '@genfeedai/helpers';
import Card from '@ui/card/Card';
import { Badge } from '@ui/primitives/badge';
import DateText from '@ui/time/DateText';
import { useTranslations } from 'next-intl';

type SchemaProperty = Record<string, unknown>;

function getSchemaProperties(
  schema: Record<string, unknown>,
): Array<[string, SchemaProperty]> {
  const properties = schema.properties;
  if (
    !properties ||
    typeof properties !== 'object' ||
    Array.isArray(properties)
  ) {
    return [];
  }
  return Object.entries(properties).filter(
    (entry): entry is [string, SchemaProperty] =>
      Boolean(entry[1]) &&
      typeof entry[1] === 'object' &&
      !Array.isArray(entry[1]),
  );
}

function SchemaFields({
  isInput = false,
  label,
  schema,
}: {
  /** An input schema: each field says whether the prompt bar can set it. */
  isInput?: boolean;
  label: string;
  schema: Record<string, unknown>;
}) {
  const translate = useTranslations('common.modelProviderContract');
  const properties = getSchemaProperties(schema);
  const coverage = isInput ? classifyProviderInputFields(schema) : null;
  const kindOf = (name: string): ProviderInputFieldKind | undefined =>
    coverage?.fields.find((field) => field.name === name)?.kind;
  const required = new Set(
    Array.isArray(schema.required) ? schema.required.map(String) : [],
  );
  const formatField = (property: SchemaProperty): string => {
    const parts: string[] = [];
    if (typeof property.type === 'string') {
      parts.push(property.type);
    }
    if (Array.isArray(property.enum)) {
      parts.push(property.enum.map(String).join(' | '));
    }
    if (property.default !== undefined) {
      parts.push(
        translate('field.default', { value: String(property.default) }),
      );
    }
    if (typeof property.minimum === 'number') {
      parts.push(translate('field.minimum', { value: property.minimum }));
    }
    if (typeof property.maximum === 'number') {
      parts.push(translate('field.maximum', { value: property.maximum }));
    }
    return parts.join(' · ') || translate('field.structuredValue');
  };

  return (
    <div>
      <h5 className="mb-2 text-xs font-medium uppercase tracking-label text-foreground/60">
        {label}
      </h5>
      {coverage && coverage.unmapped.length > 0 && (
        <p
          className="mb-2 text-xs text-warning"
          data-testid="provider-contract-unmapped-inputs"
        >
          {translate('unmappedInputs', {
            blocking: coverage.blocking.length,
            count: coverage.unmapped.length,
          })}
        </p>
      )}
      {properties.length === 0 ? (
        <p className="text-xs text-foreground/50">
          {translate('noTopLevelFields')}
        </p>
      ) : (
        <div className="space-y-2">
          {properties.map(([name, property]) => (
            <Card
              variant={CardVariant.INSET}
              padding={CardPadding.SM}
              key={name}
            >
              <div className="flex flex-wrap items-center gap-2">
                <code className="text-xs text-foreground">{name}</code>
                {required.has(name) && (
                  <Badge variant="outline">{translate('field.required')}</Badge>
                )}
                {kindOf(name) === 'control' && (
                  <Badge variant="success">
                    {translate('field.inPromptBar')}
                  </Badge>
                )}
                {kindOf(name) === 'unmapped' && (
                  <Badge variant="warning">
                    {translate('field.notInPromptBar')}
                  </Badge>
                )}
              </div>
              <p className="mt-1 text-xs text-foreground/60">
                {formatField(property)}
              </p>
              {typeof property.description === 'string' && (
                <p className="mt-1 text-xs text-foreground/50">
                  {property.description}
                </p>
              )}
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}

function ContractSnapshot({
  label,
  snapshot,
}: {
  label: string;
  snapshot: IModelProviderContractSnapshot;
}) {
  const translate = useTranslations('common.modelProviderContract');
  const pricing = [snapshot.unitPrice, snapshot.currency, snapshot.billingUnit]
    .filter(Boolean)
    .join(' · ');

  return (
    <section className="space-y-4 rounded-lg border border-border p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 className="text-sm font-medium text-foreground">{label}</h4>
        <Badge
          variant={
            snapshot.mappingStatus === 'supported'
              ? 'success'
              : ButtonVariant.SECONDARY
          }
        >
          {snapshot.mappingStatus}
        </Badge>
      </div>
      <div className="space-y-1 text-xs text-foreground/60">
        <p>
          <span className="text-foreground/80">
            {translate('versionLabel')}
          </span>{' '}
          <code className="break-all">{snapshot.version}</code>
        </p>
        {snapshot.schemaFamily && (
          <p>
            <span className="text-foreground/80">
              {translate('familyLabel')}
            </span>{' '}
            {snapshot.schemaFamily}
          </p>
        )}
        {pricing && (
          <p>
            <span className="text-foreground/80">
              {translate('pricingLabel')}
            </span>{' '}
            {pricing}
          </p>
        )}
        <p>
          <span className="text-foreground/80">
            {translate('discoveredAtLabel')}
          </span>{' '}
          <DateText value={snapshot.discoveredAt} />
        </p>
        <p>
          <span className="text-foreground/80">
            {translate('lastSeenLabel')}
          </span>{' '}
          <DateText value={snapshot.lastSeenAt} />
        </p>
        {snapshot.unsupportedReason && (
          <p className="text-destructive">{snapshot.unsupportedReason}</p>
        )}
      </div>
      <SchemaFields
        isInput
        label={translate('inputSchema')}
        schema={snapshot.inputSchema}
      />
      <SchemaFields
        label={translate('outputSchema')}
        schema={snapshot.outputSchema}
      />
    </section>
  );
}

export default function ModelProviderContractDetails({
  contracts,
  isError,
  isLoading,
}: {
  contracts?: IModelProviderContracts;
  isError: boolean;
  isLoading: boolean;
}) {
  const translate = useTranslations('common.modelProviderContract');

  return (
    <div className="mt-6 space-y-3 border-t border-border pt-4">
      <div>
        <h3 className="text-sm font-medium text-foreground">
          {translate('title')}
        </h3>
        {contracts && (
          <p className="mt-1 break-all font-mono text-xs text-foreground/50">
            {contracts.provider} · {contracts.endpoint}
          </p>
        )}
      </div>
      {isLoading && (
        <p className="text-sm text-foreground/60">{translate('loading')}</p>
      )}
      {isError && (
        <p className="text-sm text-destructive">{translate('error')}</p>
      )}
      {!isLoading && !isError && contracts?.pending && (
        <ContractSnapshot
          label={translate('pendingReview')}
          snapshot={contracts.pending}
        />
      )}
      {!isLoading && !isError && contracts?.reviewed && (
        <ContractSnapshot
          label={translate('reviewedRuntime')}
          snapshot={contracts.reviewed}
        />
      )}
      {!isLoading &&
        !isError &&
        !contracts?.pending &&
        !contracts?.reviewed && (
          <p className="text-sm text-foreground/60">{translate('empty')}</p>
        )}
    </div>
  );
}
