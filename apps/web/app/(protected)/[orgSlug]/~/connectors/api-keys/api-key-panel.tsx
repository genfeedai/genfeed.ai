'use client';

import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import {
  readApiKeyAllowedBrandIds,
  resolveApiKeyPermissionLevels,
} from '@genfeedai/contracts/constants';
import { formatShortDate } from '@genfeedai/helpers/formatting/date/short-date.helper';
import { Badge } from '@ui/primitives/badge';
import { Button } from '@ui/primitives/button';
import {
  DefinitionDetail,
  DefinitionList,
  DefinitionRow,
  DefinitionTerm,
} from '@ui/primitives/definition-list';
import { Text } from '@ui/typography/text';
import { RefreshCw, Trash2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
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
  pendingLevels,
}: ApiKeyPanelProps) {
  const translate = useTranslations('common.settings.apiKeys');
  // A toggle moves at once and goes back if the save fails: the page holds
  // the levels being saved until the save settles.
  const levels = pendingLevels ?? resolveApiKeyPermissionLevels(apiKey.scopes);
  const status = getApiKeyStatus(apiKey);
  const brandIds = readApiKeyAllowedBrandIds(apiKey.metadata);
  const brandsText = brandIds
    ? brandIds
        .map((id) => brands.find((brand) => brand.id === id)?.label ?? id)
        .join(', ')
    : translate('fields.allBrands');
  const preset = matchApiKeyPreset(levels);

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
        <Text as="h4" variant="eyebrow" size="xs">
          {translate('panel.permissions')}
        </Text>
        <ApiKeyPermissionEditor
          isDisabled={Boolean(pendingLevels) || isMutating}
          levels={levels}
          onLevelChange={(resourceId, level) =>
            onLevelChange(apiKey, resourceId, level)
          }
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
