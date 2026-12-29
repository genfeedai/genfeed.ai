import { SocialConversationType } from '@genfeedai/contracts';
import type {
  SocialAutomationState,
  SocialPlatform,
} from '@genfeedai/contracts/interfaces';
import { toConnectedAccount } from '@genfeedai/helpers/publisher/connected-account.helper';
import { accountFilterOption } from '@ui/display/connected-account/account-filter-option';
import FilterMenu from '@ui/navigation/filter-menu/FilterMenu';
import { useTranslations } from 'next-intl';
import type { MessagesFilterMenuProps } from '@/features/messages/props/messages-filter-menu.props';
import type {
  MessagesInboxView,
  MessagesSurface,
} from '@/props/messages/messages-conversation-sidebar.props';
import {
  ALL_BRANDS_FILTER,
  isMessagesStatusTab,
} from './messages-page.helpers';

/** The statuses without a tab above the list (`MESSAGES_STATUS_TABS`). */
const VIEW_OPTIONS = [
  'resolved',
  'archived',
  'all',
] as const satisfies readonly MessagesInboxView[];

const SURFACE_OPTIONS = [
  { messageKey: 'all', value: 'all' },
  { messageKey: 'dms', value: SocialConversationType.DM },
  { messageKey: 'replies', value: SocialConversationType.REPLY },
  { messageKey: 'comments', value: SocialConversationType.COMMENT },
] as const satisfies ReadonlyArray<{
  messageKey: 'all' | 'comments' | 'dms' | 'replies';
  value: MessagesSurface;
}>;

const PLATFORM_OPTIONS = [
  'all',
  'youtube',
  'facebook',
  'instagram',
  'tiktok',
  'twitter',
  'linkedin',
  'threads',
] as const satisfies ReadonlyArray<SocialPlatform | 'all'>;

const AUTOMATION_OPTIONS = [
  'all',
  'manual',
  'drafted',
  'pending_approval',
  'automated',
  'failed',
] as const satisfies ReadonlyArray<SocialAutomationState | 'all'>;

/**
 * Every inbox narrowing — status, type, brand, platform, automation, account —
 * as facets of the shared Filters menu, so the conversation list has no
 * in-content selects. Inbox, Unread and Review are the tabs above the list, so
 * Status here offers only the others; the page keeps either in `?status=`.
 */
export default function MessagesFilterMenu({
  accounts,
  automationState,
  brandFilter,
  brandOptions,
  conversationType,
  credentialId,
  defaultBrandFilter,
  onAutomationStateChange,
  onBrandFilterChange,
  onClear,
  onConversationTypeChange,
  onCredentialIdChange,
  onPlatformChange,
  onViewChange,
  platform,
  view,
}: MessagesFilterMenuProps) {
  const translate = useTranslations('common.messages');

  return (
    <FilterMenu
      // Only Status can hold a value it does not list: the selected tab.
      allLabel={translate(`sidebar.views.${view}`)}
      isAttached
      facets={[
        {
          key: 'status',
          label: translate('sidebar.status'),
          onChange: (value) => onViewChange(value as MessagesInboxView),
          options: VIEW_OPTIONS.map((value) => ({
            label: translate(`sidebar.views.${value}`),
            value,
          })),
          selection: 'single',
          value: isMessagesStatusTab(view) ? '' : view,
        },
        {
          defaultValue: 'all',
          key: 'type',
          label: translate('sidebar.type'),
          onChange: (value) =>
            onConversationTypeChange(value as MessagesSurface),
          options: SURFACE_OPTIONS.map(({ messageKey, value }) => ({
            label: translate(`sidebar.surfaces.${messageKey}`),
            value,
          })),
          selection: 'single',
          value: conversationType,
        },
        ...(brandOptions.length > 0
          ? [
              {
                defaultValue: defaultBrandFilter,
                key: 'brand',
                label: translate('sidebar.brand'),
                onChange: onBrandFilterChange,
                options: [
                  {
                    label: translate('sidebar.allBrands'),
                    value: ALL_BRANDS_FILTER,
                  },
                  ...brandOptions.map((option) => ({
                    isLiteral: true,
                    label: option.label,
                    value: option.id,
                  })),
                ],
                selection: 'single' as const,
                value: brandFilter,
              },
            ]
          : []),
        {
          defaultValue: 'all',
          key: 'platform',
          label: translate('sidebar.platform'),
          onChange: (value) =>
            onPlatformChange(value as SocialPlatform | 'all'),
          options: PLATFORM_OPTIONS.map((value) => ({
            label: translate(`sidebar.platforms.${value}`),
            value,
          })),
          selection: 'single',
          value: platform,
        },
        {
          defaultValue: 'all',
          key: 'automation',
          label: translate('actions.automation'),
          onChange: (value) =>
            onAutomationStateChange(value as typeof automationState),
          options: AUTOMATION_OPTIONS.map((value) => ({
            label: translate(`sidebar.automationStates.${value}`),
            value,
          })),
          selection: 'single',
          value: automationState,
        },
        {
          defaultValue: 'all',
          key: 'account',
          label: translate('sidebar.account'),
          onChange: (value) =>
            onCredentialIdChange(value === 'all' ? '' : value),
          options: [
            { label: translate('sidebar.allAccounts'), value: 'all' },
            ...accounts.map((credential) =>
              accountFilterOption(
                toConnectedAccount(credential),
                credential.id,
              ),
            ),
          ],
          searchPlaceholder: translate('sidebar.account'),
          selection: 'single',
          value: credentialId || 'all',
        },
      ]}
      onClear={onClear}
    />
  );
}
