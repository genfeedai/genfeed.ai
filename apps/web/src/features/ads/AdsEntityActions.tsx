'use client';

import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import { Button } from '@ui/primitives/button';
import { Pause, Pencil } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import AdsEntityEditDialog from '@/features/ads/AdsEntityEditDialog';
import {
  canEditEntity,
  canPauseEntity,
} from '@/features/ads/ads-manager.helpers';
import type { AdsEntityActionsProps } from '@/features/ads/props/ads-manager.props';
import { useAdsEntityChanges } from '@/features/ads/use-ads-entity-changes';

/** Edit and pause for one campaign, ad set or ad. Both ask before they act. */
export default function AdsEntityActions({
  account,
  level,
  row,
  scope,
}: AdsEntityActionsProps) {
  const translate = useTranslations('pages.adsManager');
  const { pause, update } = useAdsEntityChanges(scope);
  const entityKey = `${scope.platform}:${scope.credentialId}:${scope.adAccountId}:${scope.loginCustomerId ?? ''}:${level}:${row.id}`;
  const [editingKey, setEditingKey] = useState<string>();
  const isEditing = editingKey === entityKey;

  if (!canEditEntity(row, scope.platform, level)) return null;

  return (
    <>
      <Button
        icon={<Pencil aria-hidden="true" className="size-3.5" />}
        label={translate('actions.edit')}
        onClick={() => setEditingKey(entityKey)}
        size={ButtonSize.SM}
        variant={ButtonVariant.SECONDARY}
      />
      {canPauseEntity(row, scope.platform, level) ? (
        <Button
          icon={<Pause aria-hidden="true" className="size-3.5" />}
          label={translate('actions.pause')}
          onClick={() => pause(level, row)}
          size={ButtonSize.SM}
          variant={ButtonVariant.SECONDARY}
        />
      ) : null}
      {isEditing ? (
        <AdsEntityEditDialog
          account={account}
          key={entityKey}
          level={level}
          onClose={() => setEditingKey(undefined)}
          onSave={(changes) => update(level, row.id, changes)}
          row={row}
        />
      ) : null}
    </>
  );
}
