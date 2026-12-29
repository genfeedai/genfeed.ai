'use client';

import { ContextSidebarPanel } from '@contexts/ui/context-sidebar-context';
import { getActionDefinition } from '@genfeedai/actions';
import {
  matchVideoResolution,
  resolveModelDefaultResolution,
  resolveModelResolutionOptions,
  videoResolutionError,
} from '@genfeedai/helpers/media/video-resolution/video-resolution.helper';
import { readRecord } from '@genfeedai/utils/data/extract.util';
import { ActionSchemaFields } from '@genfeedai/workflows/ui';
import { useUIStore, useWorkflowStore } from '@genfeedai/workflows/ui/stores';
import { TIMEZONES } from '@helpers/formatting/timezone/timezone.helper';
import ConnectedAccount from '@ui/display/connected-account/ConnectedAccount';
import ConnectedAccountAvatar from '@ui/display/connected-account/ConnectedAccountAvatar';
import { getConnectedAccountText } from '@ui/display/connected-account/connected-account.util';
import { Alert, AlertDescription } from '@ui/primitives/alert';
import { InlineMessage } from '@ui/primitives/inline-message';
import { Label } from '@ui/primitives/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@ui/primitives/select';
import { Textarea } from '@ui/primitives/textarea';
import { useTranslations } from 'next-intl';
import { useCallback, useMemo } from 'react';
import DropdownMultiSelect from '@/features/workflows/components/dropdowns/multiselect/DropdownMultiSelect';
import { WorkflowModelField } from '@/features/workflows/components/editor/WorkflowModelField';
import { WorkflowPromptPicker } from '@/features/workflows/components/editor/WorkflowPromptPicker';
import { useWorkflowActionScope } from '@/features/workflows/hooks/useWorkflowActionDefaults';
import { useWorkflowModelCatalog } from '@/features/workflows/hooks/useWorkflowModelCatalog';
import { getSocialReplyNotices } from '@/features/workflows/utils/social-reply-notices';
import { getWorkflowActionModelCategories } from '@/features/workflows/utils/workflow-model-categories';

/** The commenter-name token the reply senders fill in. */
const COMMENTER_NAME_PLACEHOLDER = '{{name}}';

const SCOPED_FIELDS = new Set([
  'agentStrategyId',
  'brandId',
  'credentialId',
  'credentialIds',
  'minScore',
  'organizationId',
  'timezone',
  'topics',
]);

function schemaProperties(schema: object): Record<string, unknown> {
  if (!('properties' in schema)) {
    return {};
  }
  const properties = (schema as { properties?: unknown }).properties;
  return properties !== null &&
    typeof properties === 'object' &&
    !Array.isArray(properties)
    ? (properties as Record<string, unknown>)
    : {};
}

function FieldLabel({ htmlFor, label }: { htmlFor: string; label: string }) {
  return (
    <Label htmlFor={htmlFor} className="text-xs text-foreground">
      {label}
    </Label>
  );
}

export function CloudActionNodeInspector() {
  const translate = useTranslations('pages.workflows.actionInspector');
  const selectedNodeId = useUIStore((state) => state.selectedNodeId);
  const selectNode = useUIStore((state) => state.selectNode);
  const node = useWorkflowStore((state) =>
    selectedNodeId
      ? state.nodes.find((candidate) => candidate.id === selectedNodeId)
      : undefined,
  );
  const updateNodeData = useWorkflowStore((state) => state.updateNodeData);
  const scope = useWorkflowActionScope();
  const data = readRecord(node?.data);
  const actionId = typeof data.actionId === 'string' ? data.actionId : '';
  const action = getActionDefinition(actionId);
  const parameters = readRecord(data.parameters);
  const properties = schemaProperties(action?.inputSchema ?? {});

  const handleChange = useCallback(
    (field: string, value: unknown) => {
      if (!node) return;
      const nextParameters = { ...parameters };
      if (
        value === undefined ||
        value === '' ||
        (Array.isArray(value) && value.length === 0)
      ) {
        delete nextParameters[field];
      } else {
        nextParameters[field] = value;
      }
      updateNodeData(node.id, {
        [field]: value,
        parameters: nextParameters,
      });
    },
    [node, parameters, updateNodeData],
  );

  const modelCategories = action
    ? getWorkflowActionModelCategories(action.id)
    : undefined;
  const hasModelPicker = Boolean(modelCategories && properties.model);
  const catalog = useWorkflowModelCatalog(modelCategories ?? []);
  const isVideo = actionId === 'videoGen';
  const selected = isVideo
    ? catalog.models.find((row) => row.key === parameters.model)
    : undefined;
  const sizes = selected ? resolveModelResolutionOptions(selected) : [];
  const resolution =
    selected && matchVideoResolution(selected, parameters.resolution);
  const resolutionError =
    selected && videoResolutionError(selected, parameters.resolution);
  const controls = useTranslations('ui.promptBarControls');
  const hiddenFields = useMemo(() => {
    if (!hasModelPicker) return SCOPED_FIELDS;
    const fields = new Set([...SCOPED_FIELDS, 'model']);
    if (isVideo) fields.add('resolution');
    return fields;
  }, [hasModelPicker, isVideo]);
  const hasPromptField = readRecord(properties.prompt).type === 'string';
  const fieldActions = useMemo(
    () =>
      hasPromptField
        ? {
            prompt: (
              <WorkflowPromptPicker
                onSelect={(text) => handleChange('prompt', text)}
              />
            ),
          }
        : undefined,
    [handleChange, hasPromptField],
  );

  if (!node || String(node.type) !== 'genfeedAction' || !action) {
    return null;
  }

  // Only saved values: a fallback shown here would look set but never be saved.
  const brandValue =
    typeof parameters.brandId === 'string' ? parameters.brandId : '';
  const timezoneValue =
    typeof parameters.timezone === 'string' ? parameters.timezone : '';
  const strategyValue =
    typeof parameters.agentStrategyId === 'string'
      ? parameters.agentStrategyId
      : '';
  const credentialValues = Array.isArray(parameters.credentialIds)
    ? parameters.credentialIds.filter(
        (value): value is string => typeof value === 'string',
      )
    : [];
  const credentialId =
    typeof parameters.credentialId === 'string' ? parameters.credentialId : '';
  const minScore =
    typeof parameters.minScore === 'number' ? String(parameters.minScore) : '';
  const replyNotices = getSocialReplyNotices(action.id, parameters);
  const topicsValue = Array.isArray(parameters.topics)
    ? parameters.topics.filter(
        (value): value is string => typeof value === 'string',
      )
    : [];

  return (
    <ContextSidebarPanel
      onClose={() => selectNode(null)}
      selection={{
        id: node.id,
        kind: 'record',
        origin: 'user',
        subtitle: action.description,
        title: action.label,
      }}
    >
      <div className="space-y-4 p-4">
        {properties.brandId ? (
          <div className="space-y-1.5">
            <FieldLabel
              htmlFor="action-field-brandId"
              label={translate('brand')}
            />
            {scope.brands.length > 0 ? (
              <Select
                onValueChange={(value) => handleChange('brandId', value)}
                value={brandValue}
              >
                <SelectTrigger
                  className="nodrag w-full"
                  id="action-field-brandId"
                >
                  <SelectValue placeholder={translate('selectBrand')} />
                </SelectTrigger>
                <SelectContent>
                  {scope.brands.map((brand) => (
                    <SelectItem key={brand.id} value={brand.id}>
                      {brand.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            ) : (
              <p
                className="rounded-md border border-border bg-muted/40 px-3 py-2 text-sm text-foreground"
                id="action-field-brandId"
              >
                {scope.brandLabel}
              </p>
            )}
          </div>
        ) : null}

        {properties.credentialIds ? (
          <div className="space-y-1.5">
            <FieldLabel
              htmlFor="action-field-credentialIds"
              label={translate('accounts')}
            />
            {scope.credentials.length > 0 ? (
              <DropdownMultiSelect
                isSearchEnabled={scope.credentials.length > 6}
                name="credentialIds"
                onChange={(_name, values) =>
                  handleChange('credentialIds', values)
                }
                options={scope.credentials.map((credential) => ({
                  icon: (
                    <ConnectedAccountAvatar
                      account={credential}
                      isDecorative
                      size="xs"
                    />
                  ),
                  label: getConnectedAccountText(credential).primary,
                  value: credential.id,
                }))}
                placeholder={translate('selectAccounts')}
                values={credentialValues}
              />
            ) : (
              <p className="text-xs leading-relaxed text-muted-foreground">
                {translate('connectAccounts')}
              </p>
            )}
          </div>
        ) : null}

        {properties.credentialId ? (
          <div className="space-y-1.5">
            <FieldLabel
              htmlFor="action-field-credentialId"
              label={translate('account')}
            />
            <Select
              onValueChange={(value) => handleChange('credentialId', value)}
              value={credentialId || undefined}
            >
              <SelectTrigger
                className="nodrag w-full"
                id="action-field-credentialId"
              >
                <SelectValue placeholder={translate('selectAccount')} />
              </SelectTrigger>
              <SelectContent>
                {scope.credentials.map((credential) => (
                  <SelectItem key={credential.id} value={credential.id}>
                    <ConnectedAccount account={credential} size="xs" />
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        ) : null}

        {properties.timezone ? (
          <div className="space-y-1.5">
            <FieldLabel
              htmlFor="action-field-timezone"
              label={translate('timezone')}
            />
            <Select
              onValueChange={(value) => handleChange('timezone', value)}
              value={timezoneValue}
            >
              <SelectTrigger
                className="nodrag w-full"
                id="action-field-timezone"
              >
                <SelectValue placeholder={translate('selectTimezone')} />
              </SelectTrigger>
              <SelectContent>
                {TIMEZONES.map((zone) => (
                  <SelectItem key={zone.value} value={zone.value}>
                    {zone.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        ) : null}

        {properties.topics ? (
          <div className="space-y-1.5">
            <FieldLabel
              htmlFor="action-field-topics"
              label={translate('topics')}
            />
            <Textarea
              className="nodrag nopan min-h-20"
              id="action-field-topics"
              onChange={(event) =>
                handleChange(
                  'topics',
                  event.target.value
                    .split('\n')
                    .map((entry) => entry.trim())
                    .filter(Boolean),
                )
              }
              placeholder={translate('topicsPlaceholder')}
              value={topicsValue.join('\n')}
            />
          </div>
        ) : null}

        {properties.minScore ? (
          <div className="space-y-1.5">
            <FieldLabel
              htmlFor="action-field-minScore"
              label={translate('minScore')}
            />
            <Select
              onValueChange={(value) => handleChange('minScore', Number(value))}
              value={minScore || undefined}
            >
              <SelectTrigger
                className="nodrag w-full"
                id="action-field-minScore"
              >
                <SelectValue placeholder={translate('minScorePlaceholder')} />
              </SelectTrigger>
              <SelectContent>
                {[7, 8, 9, 10].map((score) => (
                  <SelectItem key={score} value={String(score)}>
                    {score}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        ) : null}

        {properties.agentStrategyId ? (
          <div className="space-y-1.5">
            <FieldLabel
              htmlFor="action-field-agentStrategyId"
              label={translate('strategy')}
            />
            <Select
              onValueChange={(value) =>
                handleChange(
                  'agentStrategyId',
                  value === '__none__' ? undefined : value,
                )
              }
              value={strategyValue || '__none__'}
            >
              <SelectTrigger
                className="nodrag w-full"
                id="action-field-agentStrategyId"
              >
                <SelectValue placeholder={translate('noStrategy')} />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="__none__">
                  {translate('noStrategy')}
                </SelectItem>
                {scope.strategies.map((strategy) => (
                  <SelectItem key={strategy.id} value={strategy.id}>
                    {strategy.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        ) : null}

        {hasModelPicker && modelCategories ? (
          <WorkflowModelField
            catalog={catalog}
            onChange={(model) => {
              if (!isVideo) return handleChange('model', model);
              const row = catalog.models.find(
                (candidate) => candidate.key === model,
              );
              if (!row) return;
              const size =
                matchVideoResolution(row, parameters.resolution) ??
                resolveModelDefaultResolution(row);
              // The serializer overlays top-level editor fields on the saved
              // parameters. Update both in one edit, even when removing a tier.
              const next: Record<string, unknown> = { ...parameters, model };
              if (size) next.resolution = size;
              else delete next.resolution;
              updateNodeData(node.id, {
                model,
                resolution: size,
                parameters: next,
              });
            }}
            value={typeof parameters.model === 'string' ? parameters.model : ''}
          />
        ) : null}

        {sizes.length > 0 ? (
          <div className="space-y-1.5">
            <FieldLabel
              htmlFor="action-field-resolution"
              label={controls('resolution')}
            />
            <Select
              value={resolution ?? ''}
              onValueChange={(value) => handleChange('resolution', value)}
            >
              <SelectTrigger
                id="action-field-resolution"
                className="nodrag w-full"
              >
                <SelectValue>
                  {sizes.find((option) => option.value === resolution)?.label ??
                    '—'}
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                {sizes.map((option) => (
                  <SelectItem key={option.value} value={option.value}>
                    {option.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {resolutionError ? (
              <InlineMessage tone="error">
                {translate('unsupportedResolution', {
                  size: String(parameters.resolution),
                  choices: sizes.map((option) => option.value).join(', '),
                })}
              </InlineMessage>
            ) : null}
          </div>
        ) : null}

        {Object.keys(properties).some((field) => !hiddenFields.has(field)) ? (
          <ActionSchemaFields
            fieldActions={fieldActions}
            hiddenFields={hiddenFields}
            onChange={handleChange}
            schema={action.inputSchema}
            values={parameters}
          />
        ) : null}

        {replyNotices.map((notice) => (
          <Alert key={notice.key} size="sm" variant={notice.variant}>
            <AlertDescription>
              {translate(`notices.${notice.key}`, {
                placeholder: COMMENTER_NAME_PLACEHOLDER,
              })}
            </AlertDescription>
          </Alert>
        ))}
      </div>
    </ContextSidebarPanel>
  );
}
