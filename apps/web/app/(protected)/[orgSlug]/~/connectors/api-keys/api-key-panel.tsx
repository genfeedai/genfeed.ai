'use client';

import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import {
  readApiKeyAllowedBrandIds,
  resolveApiKeyPermissionLevels,
} from '@genfeedai/contracts/constants';
import type { ApiKeyPermissionLevel } from '@genfeedai/contracts/interfaces';
import { formatShortDate } from '@genfeedai/helpers/formatting/date/short-date.helper';
import { Badge } from '@ui/primitives/badge';
import { Button } from '@ui/primitives/button';
import {
  DefinitionDetail,
  DefinitionList,
  DefinitionRow,
  DefinitionTerm,
} from '@ui/primitives/definition-list';
import { RefreshCw, Trash2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import type { ApiKeyPanelProps } from '@/features/settings/props/api-keys-content.props';
import ApiKeyPermissionEditor from './api-key-permission-editor';
import {
  countGrantedResources,
  formatApiKeyTail,
  getApiKeyStatus,
  matchApiKeyPreset,
} from './api-keys.util';

const STATUS_VARIANT = {
  active: 'success',
  expired: 'destructive',
  expiring: 'warning',
} as const;

/** What the table row opens in the side panel: facts about the key, its permissions as toggles that save as they change, then Rotate and Revoke. */
export default function ApiKeyPanel({
  apiKey,
  brands,
  isMutating,
  onLevelChange,
  onRevoke,
  onRotate,
}: ApiKeyPanelProps) {
  const translate = useTranslations('common.settings.apiKeys');
  const savedLevels = resolveApiKeyPermissionLevels(apiKey.scopes);
  // A toggle moves at once and goes back if the save fails; a refetch brings
  // the saved scopes, which the parent keys this panel on.
  const [levels, setLevels] = useState(savedLevels);
  const [isSaving, setIsSaving] = useState(false);
  const status = getApiKeyStatus(apiKey);
  const brandIds = readApiKeyAllowedBrandIds(apiKey.metadata);
  const brandsText = brandIds
    ? brandIds
        .map((id) => brands.find((brand) => brand.id === id)?.label ?? id)
        .join(', ')
    : translate('fields.allBrands');
  const preset = matchApiKeyPreset(levels);

  const handleLevelChange = async (
    resourceId: string,
    level: ApiKeyPermissionLevel,
  ) => {
    const previous = levels;
    setLevels({ ...levels, [resourceId]: level });
    setIsSaving(true);
    const isSaved = await onLevelChange(apiKey, resourceId, level);
    setIsSaving(false);
    if (!isSaved) setLevels(previous);
  };

  return (
    <div className="flex flex-col gap-5 p-4" data-testid="api-key-panel">
      <DefinitionList variant="properties">
        <DefinitionRow>
          <DefinitionTerm variant="muted">
            {translate('panel.key')}
          </DefinitionTerm>
          <DefinitionDetail>
            <code className="font-mono text-xs" data-testid="api-key-tail">
              {formatApiKeyTail(apiKey.keyLastFour)}
            </code>
          </DefinitionDetail>
        </DefinitionRow>
        <DefinitionRow>
          <DefinitionTerm variant="muted">
            {translate('columns.status')}
          </DefinitionTerm>
          <DefinitionDetail>
            <Badge variant={STATUS_VARIANT[status]}>
              {translate(`status.${status}`)}
            </Badge>
          </DefinitionDetail>
        </DefinitionRow>
        <DefinitionRow>
          <DefinitionTerm variant="muted">
            {translate('columns.access')}
          </DefinitionTerm>
          <DefinitionDetail>
            <Badge variant="secondary">
              {preset
                ? translate(`presets.${preset}`)
                : translate('presets.custom', {
                    count: countGrantedResources(levels),
                  })}
            </Badge>
          </DefinitionDetail>
        </DefinitionRow>
        <DefinitionRow>
          <DefinitionTerm variant="muted">
            {translate('panel.brands')}
          </DefinitionTerm>
          <DefinitionDetail>{brandsText}</DefinitionDetail>
        </DefinitionRow>
        <DefinitionRow>
          <DefinitionTerm variant="muted">
            {translate('columns.lastUsed')}
          </DefinitionTerm>
          <DefinitionDetail>
            {formatShortDate(apiKey.lastUsedAt) || translate('list.never')}
          </DefinitionDetail>
        </DefinitionRow>
        <DefinitionRow>
          <DefinitionTerm variant="muted">
            {translate('fields.expires')}
          </DefinitionTerm>
          <DefinitionDetail>
            {formatShortDate(apiKey.expiresAt) || translate('list.never')}
          </DefinitionDetail>
        </DefinitionRow>
        <DefinitionRow>
          <DefinitionTerm variant="muted">
            {translate('panel.created')}
          </DefinitionTerm>
          <DefinitionDetail>
            {formatShortDate(apiKey.createdAt)}
          </DefinitionDetail>
        </DefinitionRow>
        {apiKey.rateLimit ? (
          <DefinitionRow>
            <DefinitionTerm variant="muted">
              {translate('fields.rateLimit')}
            </DefinitionTerm>
            <DefinitionDetail>
              {translate('panel.perMinute', { count: apiKey.rateLimit })}
            </DefinitionDetail>
          </DefinitionRow>
        ) : null}
        {apiKey.allowedIps.length > 0 ? (
          <DefinitionRow>
            <DefinitionTerm variant="muted">
              {translate('fields.allowedIps')}
            </DefinitionTerm>
            <DefinitionDetail>{apiKey.allowedIps.join(', ')}</DefinitionDetail>
          </DefinitionRow>
        ) : null}
      </DefinitionList>

      <div className="flex flex-col gap-2">
        <h4 className="text-xs font-medium uppercase tracking-label text-muted-foreground">
          {translate('panel.permissions')}
        </h4>
        <ApiKeyPermissionEditor
          isDisabled={isSaving || isMutating}
          levels={levels}
          onLevelChange={handleLevelChange}
        />
      </div>

      <p className="text-xs text-muted-foreground">
        {apiKey.keyLastFour
          ? translate('panel.shownOnce')
          : translate('panel.noTail')}
      </p>

      <div className="flex flex-wrap gap-2">
        <Button
          icon={<RefreshCw className="size-3.5" />}
          isDisabled={isMutating}
          label={translate('actions.rotate')}
          onClick={() => onRotate(apiKey)}
          size={ButtonSize.SM}
          variant={ButtonVariant.SECONDARY}
        />
        <Button
          icon={<Trash2 className="size-3.5" />}
          isDisabled={isMutating}
          label={translate('actions.revoke')}
          onClick={() => onRevoke(apiKey)}
          size={ButtonSize.SM}
          variant={ButtonVariant.SECONDARY}
        />
      </div>
    </div>
  );
}
