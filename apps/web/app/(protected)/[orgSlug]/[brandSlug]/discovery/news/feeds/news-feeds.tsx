'use client';

import {
  ButtonSize,
  ButtonVariant,
  parseRssApprovalMode,
  parseRssImportPolicy,
  RssApprovalMode,
  RssImportPolicy,
} from '@genfeedai/contracts';
import type { ICredential, IRssSource } from '@genfeedai/contracts/interfaces';
import { formatShortDate } from '@genfeedai/helpers/formatting/date/short-date.helper';
import { isAdsOnlyConnection } from '@genfeedai/helpers/oauth/ads-only-connection.helper';
import { logger } from '@services/core/logger.service';
import { NotificationsService } from '@services/core/notifications.service';
import ButtonRefresh from '@ui/buttons/refresh/button-refresh/ButtonRefresh';
import SearchField from '@ui/content/search-field/SearchField';
import AppTable from '@ui/display/table/Table';
import Container from '@ui/layout/container/Container';
import SubbarControls from '@ui/layout/subbar-controls/SubbarControls';
import { Alert } from '@ui/primitives/alert';
import { Badge } from '@ui/primitives/badge';
import { Button } from '@ui/primitives/button';
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@ui/primitives/dialog';
import { InlineMessage } from '@ui/primitives/inline-message';
import { Input } from '@ui/primitives/input';
import { Label } from '@ui/primitives/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@ui/primitives/select';
import { Switch } from '@ui/primitives/switch';
import { MetaLine } from '@ui/typography/meta-line';
import { Plus, RefreshCw, Rss, Trash2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useCallback, useMemo, useState } from 'react';
import ConnectedAccountChecklist from '@/features/settings/components/connected-account-picker/ConnectedAccountChecklist';
import ConnectedAccountStack from '@/features/settings/components/connected-account-picker/ConnectedAccountStack';
import { useRssSources } from '@/hooks/data/content/use-rss-sources';
import { useBrandDetail } from '@/hooks/pages/use-brand-detail/use-brand-detail';

/**
 * What a feed does with a new item. The API stores an import policy and an
 * approval mode, but only these three pairs behave differently: without AUTO
 * every item becomes a draft.
 */
const NEW_ITEM_ACTIONS = {
  saveDrafts: {
    approvalMode: RssApprovalMode.APPROVAL,
    badge: 'secondary',
    importPolicy: RssImportPolicy.DRAFT,
  },
  publishScheduled: {
    approvalMode: RssApprovalMode.AUTO,
    badge: 'info',
    importPolicy: RssImportPolicy.SCHEDULED,
  },
  publishNow: {
    approvalMode: RssApprovalMode.AUTO,
    badge: 'info',
    importPolicy: RssImportPolicy.PUBLISH_NOW,
  },
} as const;

type NewItemAction = keyof typeof NEW_ITEM_ACTIONS;

const NEW_ITEM_ACTION_KEYS: NewItemAction[] = [
  'saveDrafts',
  'publishScheduled',
  'publishNow',
];

function newItemActionOf(source: IRssSource): NewItemAction {
  const approvalMode = parseRssApprovalMode(source.approvalMode);
  const importPolicy = parseRssImportPolicy(source.importPolicy);
  return (
    NEW_ITEM_ACTION_KEYS.find(
      (key) =>
        NEW_ITEM_ACTIONS[key].approvalMode === approvalMode &&
        NEW_ITEM_ACTIONS[key].importPolicy === importPolicy,
    ) ?? 'saveDrafts'
  );
}

const URL_SCHEME_PATTERN = /^https?:\/\//;

function stripScheme(url: string): string {
  return url.replace(URL_SCHEME_PATTERN, '');
}

function matchesSearch(source: IRssSource, query: string): boolean {
  const needle = query.trim().toLowerCase();
  return (
    !needle ||
    source.label.toLowerCase().includes(needle) ||
    source.feedUrl.toLowerCase().includes(needle)
  );
}

/**
 * The RSS feeds behind a brand's news. Each one also turns its new items into
 * posts, so every row says whether those publish without a review.
 */
export default function NewsFeeds() {
  const t = useTranslations('ui.discovery.newsFeeds');
  const notifications = NotificationsService.getInstance();
  const {
    brand,
    brandId,
    handleRefreshBrand,
    hasBrandId,
    isLoading: isBrandLoading,
  } = useBrandDetail();
  const {
    create,
    isLoading,
    pollNow,
    refresh: refreshSources,
    remove,
    sources,
    update,
  } = useRssSources({ brandId });

  const [search, setSearch] = useState('');
  const [isRefreshing, setIsRefreshing] = useState(false);
  const rows = useMemo(
    () => sources.filter((source) => matchesSearch(source, search)),
    [sources, search],
  );
  const isFilteredEmpty = sources.length > 0 && rows.length === 0;

  // The brand carries the connected accounts a source targets, so a refresh
  // reloads both.
  const refresh = useCallback(async () => {
    setIsRefreshing(true);
    try {
      await Promise.all([handleRefreshBrand(), refreshSources()]);
    } finally {
      setIsRefreshing(false);
    }
  }, [handleRefreshBrand, refreshSources]);

  const timezone =
    (brand?.agentConfig as { schedule?: { timezone?: string } } | undefined)
      ?.schedule?.timezone || 'UTC';
  const connectedCredentials = useMemo(
    () =>
      (brand?.credentials ?? []).filter(
        (credential) =>
          credential.isConnected &&
          credential.id &&
          !isAdsOnlyConnection(credential),
      ),
    [brand?.credentials],
  );

  const [isAddOpen, setIsAddOpen] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [feedUrl, setFeedUrl] = useState('');
  const [label, setLabel] = useState('');
  const [newItemAction, setNewItemAction] =
    useState<NewItemAction>('saveDrafts');
  const [selectedCredentialIds, setSelectedCredentialIds] = useState<string[]>(
    [],
  );

  const openAdd = useCallback(() => {
    setFeedUrl('');
    setLabel('');
    setNewItemAction('saveDrafts');
    setSelectedCredentialIds([]);
    setIsAddOpen(true);
  }, []);

  const handleCreate = useCallback(async () => {
    const nextUrl = feedUrl.trim();
    if (!nextUrl || selectedCredentialIds.length === 0) {
      return;
    }
    const channels = connectedCredentials.filter((credential) =>
      selectedCredentialIds.includes(credential.id),
    );
    const { approvalMode, importPolicy } = NEW_ITEM_ACTIONS[newItemAction];
    setIsSaving(true);
    try {
      await create({
        approvalMode,
        brandId,
        feedUrl: nextUrl,
        importPolicy,
        label: label.trim() || stripScheme(nextUrl),
        targetChannels: channels.map((credential) => ({
          credentialId: credential.id,
          platform: String(credential.platform).toLowerCase(),
        })),
        timezone,
      });
      setIsAddOpen(false);
      notifications.success(t('saved'));
    } catch (error) {
      logger.error('Failed to create RSS source', error);
      notifications.error(t('createFailed'));
    } finally {
      setIsSaving(false);
    }
  }, [
    brandId,
    connectedCredentials,
    create,
    feedUrl,
    label,
    newItemAction,
    notifications,
    selectedCredentialIds,
    t,
    timezone,
  ]);

  const handleToggleEnabled = useCallback(
    async (source: IRssSource, isEnabled: boolean) => {
      try {
        await update(source.id, { isEnabled });
      } catch (error) {
        logger.error('Failed to update RSS source', error);
        notifications.error(t('updateFailed'));
      }
    },
    [notifications, t, update],
  );

  const handlePollNow = useCallback(
    async (source: IRssSource) => {
      try {
        await pollNow(source.id);
        notifications.success(t('pollStarted'));
      } catch (error) {
        logger.error('Failed to poll RSS source', error);
        notifications.error(t('pollFailed'));
      }
    },
    [notifications, pollNow, t],
  );

  const handleDelete = useCallback(
    async (source: IRssSource) => {
      try {
        await remove(source.id);
        notifications.success(t('deleted'));
      } catch (error) {
        logger.error('Failed to delete RSS source', error);
        notifications.error(t('deleteFailed'));
      }
    },
    [notifications, remove, t],
  );

  const channelsOf = useCallback(
    (source: IRssSource): ICredential[] =>
      source.targetChannels.flatMap((channel) => {
        const credential = connectedCredentials.find(
          (item) => item.id === channel.credentialId,
        );
        return credential ? [credential] : [];
      }),
    [connectedCredentials],
  );

  const columns = useMemo(
    () => [
      {
        header: t('feedColumn'),
        key: 'label',
        render: (source: IRssSource) => (
          <span className="flex flex-col leading-tight">
            <span className="text-sm font-medium">{source.label}</span>
            <span className="text-xs text-muted-foreground">
              {stripScheme(source.feedUrl)}
            </span>
          </span>
        ),
      },
      {
        header: t('newItems'),
        key: 'importPolicy',
        render: (source: IRssSource) => {
          const action = newItemActionOf(source);
          return (
            <Badge variant={NEW_ITEM_ACTIONS[action].badge}>{t(action)}</Badge>
          );
        },
      },
      {
        header: t('channelsColumn'),
        key: 'targetChannels',
        render: (source: IRssSource) => (
          <ConnectedAccountStack credentials={channelsOf(source)} />
        ),
      },
      {
        header: t('lastCheckedColumn'),
        key: 'lastPolledAt',
        render: (source: IRssSource) => (
          <span className="flex flex-col leading-tight">
            <MetaLine
              size="sm"
              items={[
                source.lastPolledAt
                  ? formatShortDate(source.lastPolledAt) || source.lastPolledAt
                  : t('neverChecked'),
                source.importedCount > 0
                  ? t('importedCount', { count: source.importedCount })
                  : null,
              ]}
            />
            {source.lastError ? (
              <InlineMessage as="span" role="none" size="xs" tone="error">
                {source.lastError}
              </InlineMessage>
            ) : null}
          </span>
        ),
      },
      {
        header: t('enabledColumn'),
        key: 'isEnabled',
        render: (source: IRssSource) => (
          <Switch
            aria-label={t('enableFeed', { label: source.label })}
            isChecked={source.isEnabled}
            onCheckedChange={(isEnabled) => {
              void handleToggleEnabled(source, isEnabled);
            }}
          />
        ),
      },
    ],
    [channelsOf, handleToggleEnabled, t],
  );

  const actions = useMemo(
    () => [
      {
        icon: <RefreshCw aria-hidden="true" />,
        onClick: (source: IRssSource) => {
          void handlePollNow(source);
        },
        tooltip: t('pollNow'),
      },
      {
        className: 'text-destructive hover:text-destructive',
        icon: <Trash2 aria-hidden="true" />,
        onClick: (source: IRssSource) => {
          void handleDelete(source);
        },
        tooltip: t('delete'),
      },
    ],
    [handleDelete, handlePollNow, t],
  );

  if (!hasBrandId) {
    return (
      <Container fullWidth icon={Rss} label={t('rssFeeds')}>
        <Alert variant="destructive">{t('invalidBrandId')}</Alert>
      </Container>
    );
  }

  // A failed brand read is not the same as having no feeds.
  const isBrandMissing = !isBrandLoading && !brand;

  return (
    // moduleChrome keeps search, refresh and Add feed in one bar on every
    // state, like the other list pages, instead of a padded title row.
    <Container
      fullWidth
      icon={Rss}
      label={t('rssFeeds')}
      leading={
        <SearchField
          ariaLabel={t('searchFeeds')}
          onSearch={setSearch}
          placeholder={t('searchFeeds')}
          value={search}
        />
      }
      moduleChrome
      refresh={
        <ButtonRefresh
          isRefreshing={isRefreshing}
          onClick={() => {
            void refresh();
          }}
        />
      }
      right={
        <SubbarControls
          primaryAction={
            isBrandMissing || isBrandLoading || isLoading ? undefined : (
              <Button
                icon={<Plus className="size-3.5" />}
                label={t('addFeed')}
                onClick={openAdd}
                variant={ButtonVariant.DEFAULT}
              />
            )
          }
        />
      }
    >
      {isBrandMissing ? (
        <Alert variant="destructive">{t('brandNotFound')}</Alert>
      ) : (
        <AppTable<IRssSource>
          actions={actions}
          ariaLabel={t('rssFeeds')}
          columns={columns}
          empty={
            isFilteredEmpty
              ? { icon: Rss, title: t('noMatches') }
              : {
                  action: {
                    icon: Plus,
                    label: t('addFeed'),
                    onClick: openAdd,
                  },
                  description: t('emptyDescription'),
                  icon: Rss,
                  title: t('emptyTitle'),
                }
          }
          getRowKey={(source) => source.id}
          isLoading={isBrandLoading || isLoading}
          items={rows}
        />
      )}

      <Dialog onOpenChange={setIsAddOpen} open={isAddOpen}>
        <DialogContent size="md">
          <DialogHeader>
            <DialogTitle>{t('addFeedTitle')}</DialogTitle>
            <DialogDescription>{t('addFeedDescription')}</DialogDescription>
          </DialogHeader>
          <DialogBody>
            <div className="flex flex-col gap-4">
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="rss-feed-url">{t('feedUrl')}</Label>
                <Input
                  id="rss-feed-url"
                  onChange={(event) => setFeedUrl(event.target.value)}
                  placeholder={t('feedUrlPlaceholder')}
                  value={feedUrl}
                />
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="rss-feed-name">{t('feedName')}</Label>
                <Input
                  id="rss-feed-name"
                  onChange={(event) => setLabel(event.target.value)}
                  placeholder={t('feedNamePlaceholder')}
                  value={label}
                />
              </div>
              <div className="flex flex-col gap-1.5">
                <Label>{t('newItems')}</Label>
                <Select
                  onValueChange={(value) => {
                    const next = NEW_ITEM_ACTION_KEYS.find(
                      (key) => key === value,
                    );
                    if (next) setNewItemAction(next);
                  }}
                  value={newItemAction}
                >
                  <SelectTrigger aria-label={t('newItems')}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {NEW_ITEM_ACTION_KEYS.map((key) => (
                      <SelectItem key={key} value={key}>
                        {t(key)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="flex flex-col gap-1.5">
                <Label>{t('targetChannels')}</Label>
                {connectedCredentials.length === 0 ? (
                  <p className="text-sm text-muted-foreground">
                    {t('connectFirst')}
                  </p>
                ) : (
                  <ConnectedAccountChecklist
                    credentials={connectedCredentials}
                    idPrefix="rss-channel"
                    onChange={setSelectedCredentialIds}
                    selectedIds={selectedCredentialIds}
                  />
                )}
              </div>
            </div>
          </DialogBody>
          <DialogFooter>
            <Button
              label={t('cancel')}
              onClick={() => setIsAddOpen(false)}
              size={ButtonSize.SM}
              variant={ButtonVariant.GHOST}
            />
            <Button
              isDisabled={
                isSaving ||
                feedUrl.trim().length === 0 ||
                selectedCredentialIds.length === 0
              }
              label={t('addFeed')}
              onClick={() => {
                void handleCreate();
              }}
              size={ButtonSize.SM}
              variant={ButtonVariant.DEFAULT}
            />
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Container>
  );
}
