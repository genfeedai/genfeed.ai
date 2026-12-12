'use client';

import {
  API_KEY_PERMISSION_GROUPS,
  getSelfServiceApiKeyPermissionLevels,
} from '@genfeedai/contracts/constants';
import type { ApiKeyPermissionLevel } from '@genfeedai/contracts/interfaces';
import { SegmentedControl } from '@ui/primitives/segmented-control';
import { Text } from '@ui/typography/text';
import { useTranslations } from 'next-intl';
import type { ApiKeyPermissionEditorProps } from '@/features/settings/props/api-keys-content.props';

/**
 * None, Read or Write per resource, in groups. Only levels a signed-in user
 * may grant to their own key are offered; Brands Write stays admin-minted.
 * `groupIds` shows only those groups, so a dialog can split the editor over
 * steps instead of scrolling.
 */
export default function ApiKeyPermissionEditor({
  groupIds,
  isDisabled = false,
  levels,
  onLevelChange,
}: ApiKeyPermissionEditorProps) {
  const translate = useTranslations('common.settings.apiKeys.permissions');
  const groups = groupIds
    ? API_KEY_PERMISSION_GROUPS.filter((group) => groupIds.includes(group.id))
    : API_KEY_PERMISSION_GROUPS;

  return (
    <div className="space-y-4">
      {groups.map((group) => (
        <section aria-labelledby={`api-key-group-${group.id}`} key={group.id}>
          <Text
            as="h3"
            variant="eyebrow"
            size="xs"
            className="mb-2"
            id={`api-key-group-${group.id}`}
          >
            {translate(`groups.${group.id}`)}
          </Text>
          <div className="space-y-2">
            {group.resources.map((resource) => {
              const resourceLabel = translate(`resources.${resource.id}`);
              const offeredLevels =
                getSelfServiceApiKeyPermissionLevels(resource);

              return (
                <div
                  className="flex items-center justify-between gap-3"
                  key={resource.id}
                >
                  <span className="min-w-0 break-words text-sm">
                    {resourceLabel}
                  </span>
                  <SegmentedControl<ApiKeyPermissionLevel>
                    ariaLabel={resourceLabel}
                    isDisabled={isDisabled}
                    onValueChange={(level) => onLevelChange(resource.id, level)}
                    options={offeredLevels.map((level) => ({
                      label: translate(`levels.${level}`),
                      value: level,
                    }))}
                    size="sm"
                    value={levels[resource.id] ?? 'none'}
                  />
                </div>
              );
            })}
          </div>
        </section>
      ))}
    </div>
  );
}
