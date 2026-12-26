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

const IMPORT_POLICY_LABEL_KEYS = {
  [RssImportPolicy.DRAFT]: 'draft',
  [RssImportPolicy.PUBLISH_NOW]: 'publishNow',
  [RssImportPolicy.SCHEDULED]: 'scheduled',
} as const;

const APPROVAL_MODE_LABEL_KEYS = {
  [RssApprovalMode.APPROVAL]: 'approval',
  [RssApprovalMode.AUTO]: 'auto',
} as const;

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
 * A brand's RSS sources as a table: each feed turns new items into posts for
 * the channels it targets. Add Source is the page's main button and opens a
 * dialog; the switch in a row enables or pauses the feed.
 */
export default function BrandRssSources() {
  const t = useTranslations('pages.brandPublishingSettings.rssSources');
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
  const [importPolicy, setImportPolicy] = useState<RssImportPolicy>(
    RssImportPolicy.DRAFT,
  );
  const [approvalMode, setApprovalMode] = useState<RssApprovalMode>(
    RssApprovalMode.APPROVAL,
  );
  const [selectedCredentialIds, setSelectedCredentialIds] = useState<string[]>(
    [],
  );

  const openAdd = useCallback(() => {
    setFeedUrl('');
    setLabel('');
    setImportPolicy(RssImportPolicy.DRAFT);
    setApprovalMode(RssApprovalMode.APPROVAL);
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
    approvalMode,
    brandId,
    connectedCredentials,
    create,
    feedUrl,
    importPolicy,
    label,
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
        header: t('sourceColumn'),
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
        header: t('importColumn'),
        key: 'importPolicy',
        render: (source: IRssSource) => (
          <span className="text-sm">
            {t(
              IMPORT_POLICY_LABEL_KEYS[
                parseRssImportPolicy(source.importPolicy)
              ],
            )}
          </span>
        ),
      },
      {
        header: t('approvalColumn'),
        key: 'approvalMode',
        render: (source: IRssSource) => (
          <span className="text-sm">
            {t(
              APPROVAL_MODE_LABEL_KEYS[
                parseRssApprovalMode(source.approvalMode)
              ],
            )}
          </span>
        ),
      },
      {
        header: t('channelsColumn'),
        key: 'targetChannels',
        render: (source: IRssSource) => (
          <ConnectedAccountStack credentials={channelsOf(source)} />
        ),
      },
      {
        header: t('lastPolledColumn'),
        key: 'lastPolledAt',
        render: (source: IRssSource) => (
          <span className="flex flex-col leading-tight">
            <MetaLine
              size="sm"
              items={[
                source.lastPolledAt
                  ? formatShortDate(source.lastPolledAt) || source.lastPolledAt
                  : t('neverPolled'),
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
            aria-label={t('enableSource', { label: source.label })}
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
      <Container fullWidth icon={Rss} label={t('rssSources')}>
        <Alert variant="destructive">{t('invalidBrandId')}</Alert>
      </Container>
    );
  }

  // A failed brand read is not the same as having no RSS sources.
  const isBrandMissing = !isBrandLoading && !brand;

  return (
    // moduleChrome keeps search, refresh and Add Source in one bar on every
    // state, like the other list pages, instead of a padded title row.
    <Container
      fullWidth
      icon={Rss}
      label={t('rssSources')}
      leading={
        <SearchField
          ariaLabel={t('searchSources')}
          onSearch={setSearch}
          placeholder={t('searchSources')}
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
                label={t('addSource')}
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
          ariaLabel={t('rssSources')}
          columns={columns}
          empty={
            isFilteredEmpty
              ? { icon: Rss, title: t('noMatchingSources') }
              : {
                  action: {
                    icon: Plus,
                    label: t('addSource'),
                    onClick: openAdd,
                  },
                  description: t('noRssSourcesDescription'),
                  icon: Rss,
                  title: t('noRssSourcesYet'),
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
            <DialogTitle>{t('addRssSource')}</DialogTitle>
            <DialogDescription>
              {t('addRssSourceDescription')}
            </DialogDescription>
          </DialogHeader>
          <DialogBody>
            <div className="flex flex-col gap-4">
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="rss-feed-url">{t('rssFeedUrl')}</Label>
                <Input
                  id="rss-feed-url"
                  onChange={(event) => setFeedUrl(event.target.value)}
                  placeholder={t('httpsExampleComFeedXml')}
                  value={feedUrl}
                />
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="rss-source-label">{t('rssSourceLabel')}</Label>
                <Input
                  id="rss-source-label"
                  onChange={(event) => setLabel(event.target.value)}
                  placeholder={t('sourceLabel')}
                  value={label}
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div className="flex flex-col gap-1.5">
                  <Label>{t('importPolicy')}</Label>
                  <Select
                    onValueChange={(value) =>
                      setImportPolicy(parseRssImportPolicy(value))
                    }
                    value={importPolicy}
                  >
                    <SelectTrigger aria-label={t('importPolicy')}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {Object.values(RssImportPolicy).map((policy) => (
                        <SelectItem key={policy} value={policy}>
                          {t(IMPORT_POLICY_LABEL_KEYS[policy])}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="flex flex-col gap-1.5">
                  <Label>{t('approvalMode')}</Label>
                  <Select
                    onValueChange={(value) =>
                      setApprovalMode(parseRssApprovalMode(value))
                    }
                    value={approvalMode}
                  >
                    <SelectTrigger aria-label={t('approvalMode')}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {Object.values(RssApprovalMode).map((mode) => (
                        <SelectItem key={mode} value={mode}>
                          {t(APPROVAL_MODE_LABEL_KEYS[mode])}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </div>
              <div className="flex flex-col gap-1.5">
                <Label>{t('targetChannels')}</Label>
                {connectedCredentials.length === 0 ? (
                  <p className="text-sm text-muted-foreground">
                    {t('connectAnAccountBeforeSaving')}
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
              label={t('addSource')}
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
