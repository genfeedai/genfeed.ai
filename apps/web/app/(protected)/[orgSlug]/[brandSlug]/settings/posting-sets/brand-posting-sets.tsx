'use client';

import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import type { ICredential, IPostingSet } from '@genfeedai/contracts/interfaces';
import { isAdsOnlyConnection } from '@genfeedai/helpers/oauth/ads-only-connection.helper';
import { useAuthedQuery } from '@hooks/auth/use-authed-query/use-authed-query';
import { useAuthedService } from '@hooks/auth/use-authed-service/use-authed-service';
import { POSTING_SETS_QUERY_KEY } from '@hooks/data/content/use-posting-sets/use-posting-sets';
import { PostingSetsService } from '@services/content/posting-sets.service';
import { logger } from '@services/core/logger.service';
import { NotificationsService } from '@services/core/notifications.service';
import { isCancelledRequest } from '@services/core/operation-error';
import { useQueryClient } from '@tanstack/react-query';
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
import { Input } from '@ui/primitives/input';
import { Label } from '@ui/primitives/label';
import { ListChecks, Plus, Trash2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useCallback, useMemo, useState } from 'react';
import ConnectedAccountChecklist from '@/features/settings/components/connected-account-picker/ConnectedAccountChecklist';
import ConnectedAccountStack from '@/features/settings/components/connected-account-picker/ConnectedAccountStack';
import { useBrandDetail } from '@/hooks/pages/use-brand-detail/use-brand-detail';
import { useNotifyOnLoadError } from '@/hooks/utils/use-notify-on-load-error/use-notify-on-load-error';

const EMPTY_POSTING_SETS: IPostingSet[] = [];

function matchesSearch(postingSet: IPostingSet, query: string): boolean {
  const needle = query.trim().toLowerCase();
  return !needle || postingSet.label.toLowerCase().includes(needle);
}

/** A request the client or the API called off: nothing to report. */
function isCancelledLoad(error: unknown): boolean {
  return (
    isCancelledRequest(error) ||
    (error instanceof Error && error.name === 'AbortError')
  );
}

/**
 * A brand's posting sets as a table: named groups of connected accounts to
 * publish to together. Create Set is the page's main button and opens a dialog.
 */
export default function BrandPostingSets() {
  const t = useTranslations('pages.brandPublishingSettings.postingSets');
  const notifications = NotificationsService.getInstance();
  const queryClient = useQueryClient();
  const {
    brand,
    brandId,
    handleRefreshBrand,
    hasBrandId,
    isLoading: isBrandLoading,
  } = useBrandDetail();
  const getPostingSetsService = useAuthedService((token: string) =>
    PostingSetsService.getInstance(token),
  );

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

  const [isCreateOpen, setIsCreateOpen] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [label, setLabel] = useState('');
  const [selectedCredentialIds, setSelectedCredentialIds] = useState<string[]>(
    [],
  );

  // Cached per brand under the shared posting-sets key: coming back to the
  // page paints the sets at once while they refresh, and a change here also
  // refreshes the posting-set picker.
  const postingSetsQuery = useAuthedQuery({
    enabled: Boolean(brandId),
    queryFn: async (service, signal) => {
      try {
        return await service.findAll({ brand: brandId }, signal);
      } catch (error) {
        if (!signal.aborted && !isCancelledLoad(error)) {
          logger.error('Failed to load posting sets', error);
        }
        throw error;
      }
    },
    queryKey: [POSTING_SETS_QUERY_KEY, 'settings', brandId],
    service: (token: string) => PostingSetsService.getInstance(token),
  });
  const { error: loadError, errorUpdatedAt } = postingSetsQuery;
  const hasLoadFailed = loadError !== null && !isCancelledLoad(loadError);
  const postingSets = postingSetsQuery.data ?? EMPTY_POSTING_SETS;

  const [search, setSearch] = useState('');
  const [isRefreshing, setIsRefreshing] = useState(false);
  const rows = useMemo(
    () => postingSets.filter((postingSet) => matchesSearch(postingSet, search)),
    [postingSets, search],
  );
  const isFilteredEmpty = postingSets.length > 0 && rows.length === 0;

  // The brand carries the connected accounts a set groups, so a refresh
  // reloads both.
  const { refetch: refetchPostingSets } = postingSetsQuery;
  const refresh = useCallback(async () => {
    setIsRefreshing(true);
    try {
      await Promise.all([handleRefreshBrand(), refetchPostingSets()]);
    } finally {
      setIsRefreshing(false);
    }
  }, [handleRefreshBrand, refetchPostingSets]);

  useNotifyOnLoadError({
    errorUpdatedAt,
    hasError: hasLoadFailed,
    notify: () => notifications.error(t('loadFailed')),
  });

  const updateCachedSets = useCallback(
    (update: (current: IPostingSet[]) => IPostingSet[]) => {
      queryClient.setQueriesData<IPostingSet[]>(
        { queryKey: [POSTING_SETS_QUERY_KEY, 'settings', brandId] },
        (current) => (current ? update(current) : current),
      );
      // The picker reads enabled sets under the same prefix.
      void queryClient.invalidateQueries({
        predicate: (query) =>
          query.queryKey[0] === POSTING_SETS_QUERY_KEY &&
          query.queryKey[1] !== 'settings',
      });
    },
    [brandId, queryClient],
  );

  const openCreate = useCallback(() => {
    setLabel('');
    setSelectedCredentialIds([]);
    setIsCreateOpen(true);
  }, []);

  const handleCreate = useCallback(async () => {
    const nextLabel = label.trim();
    if (!brandId || !nextLabel || selectedCredentialIds.length === 0) {
      return;
    }
    setIsSaving(true);
    try {
      const service = await getPostingSetsService();
      const selected = connectedCredentials.filter((credential) =>
        selectedCredentialIds.includes(credential.id),
      );
      const created = await service.post({
        brandId,
        label: nextLabel,
        targets: selected.map((credential, index) => ({
          credentialId: credential.id,
          order: index,
          platform: credential.platform,
          targetKey: `${String(credential.platform).toLowerCase()}:${credential.id}`,
        })),
      });
      updateCachedSets((current) => [created, ...current]);
      setIsCreateOpen(false);
      notifications.success(t('created'));
    } catch (error) {
      logger.error('Failed to create posting set', error);
      notifications.error(t('createFailed'));
    } finally {
      setIsSaving(false);
    }
  }, [
    brandId,
    connectedCredentials,
    getPostingSetsService,
    label,
    notifications,
    selectedCredentialIds,
    t,
    updateCachedSets,
  ]);

  const handleDelete = useCallback(
    async (postingSet: IPostingSet) => {
      try {
        const service = await getPostingSetsService();
        await service.delete(postingSet.id);
        updateCachedSets((current) =>
          current.filter((set) => set.id !== postingSet.id),
        );
        notifications.success(t('deleted'));
      } catch (error) {
        logger.error('Failed to delete posting set', error);
        notifications.error(t('deleteFailed'));
      }
    },
    [getPostingSetsService, notifications, t, updateCachedSets],
  );

  const credentialsOf = useCallback(
    (postingSet: IPostingSet): ICredential[] =>
      postingSet.targets.flatMap((target) => {
        const credential = connectedCredentials.find(
          (item) => item.id === target.credentialId,
        );
        return credential ? [credential] : [];
      }),
    [connectedCredentials],
  );

  const columns = useMemo(
    () => [
      {
        header: t('setColumn'),
        key: 'label',
        render: (postingSet: IPostingSet) => (
          <span className="text-sm font-medium">{postingSet.label}</span>
        ),
      },
      {
        header: t('channelsColumn'),
        key: 'targets',
        render: (postingSet: IPostingSet) => (
          <ConnectedAccountStack credentials={credentialsOf(postingSet)} />
        ),
      },
      {
        header: t('statusColumn'),
        key: 'status',
        render: (postingSet: IPostingSet) => {
          const unhealthy = (postingSet.validation?.targets ?? []).filter(
            (target) => target.state !== 'valid',
          );
          if (unhealthy.length === 0) {
            return <Badge variant="success">{t('ready')}</Badge>;
          }
          return (
            <span className="flex flex-wrap gap-1.5">
              {unhealthy.map((target) => (
                <Badge
                  key={`${target.targetKey}-${target.state}`}
                  variant={
                    target.state === 'disconnected' ||
                    target.state === 'disabled'
                      ? 'warning'
                      : 'destructive'
                  }
                >
                  {target.state.replace('_', ' ')}
                </Badge>
              ))}
            </span>
          );
        },
      },
    ],
    [credentialsOf, t],
  );

  const actions = useMemo(
    () => [
      {
        className: 'text-destructive hover:text-destructive',
        icon: <Trash2 aria-hidden="true" />,
        onClick: (postingSet: IPostingSet) => {
          void handleDelete(postingSet);
        },
        tooltip: t('delete'),
      },
    ],
    [handleDelete, t],
  );

  if (!hasBrandId) {
    return (
      <Container fullWidth icon={ListChecks} label={t('postingSets')}>
        <Alert variant="destructive">{t('invalidBrandId')}</Alert>
      </Container>
    );
  }

  // A failed brand read is not the same as having no posting sets.
  const isBrandMissing = !isBrandLoading && !brand;

  return (
    // moduleChrome keeps search, refresh and Create Set in one bar on every
    // state, like the other list pages, instead of a padded title row.
    <Container
      fullWidth
      icon={ListChecks}
      label={t('postingSets')}
      leading={
        <SearchField
          ariaLabel={t('searchSets')}
          onSearch={setSearch}
          placeholder={t('searchSets')}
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
            isBrandMissing ? undefined : (
              <Button
                icon={<Plus className="size-3.5" />}
                label={t('createSet')}
                onClick={openCreate}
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
        <AppTable<IPostingSet>
          actions={actions}
          ariaLabel={t('postingSets')}
          columns={columns}
          empty={
            isFilteredEmpty
              ? { icon: ListChecks, title: t('noMatchingSets') }
              : {
                  action: {
                    icon: Plus,
                    label: t('createSet'),
                    onClick: openCreate,
                  },
                  description: t('noPostingSetsDescription'),
                  icon: ListChecks,
                  title: t('noPostingSetsYet'),
                }
          }
          getRowKey={(postingSet) => postingSet.id}
          isLoading={isBrandLoading || postingSetsQuery.isPending}
          items={rows}
        />
      )}

      <Dialog onOpenChange={setIsCreateOpen} open={isCreateOpen}>
        <DialogContent size="md">
          <DialogHeader>
            <DialogTitle>{t('createPostingSet')}</DialogTitle>
            <DialogDescription>
              {t('createPostingSetDescription')}
            </DialogDescription>
          </DialogHeader>
          <DialogBody>
            <div className="flex flex-col gap-4">
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="posting-set-label">{t('labelField')}</Label>
                <Input
                  id="posting-set-label"
                  onChange={(event) => setLabel(event.target.value)}
                  placeholder={t('setLabel')}
                  value={label}
                />
              </div>
              <div className="flex flex-col gap-1.5">
                <Label>{t('accounts')}</Label>
                {connectedCredentials.length === 0 ? (
                  <p className="text-sm text-muted-foreground">
                    {t('connectASocialAccountTo')}
                  </p>
                ) : (
                  <ConnectedAccountChecklist
                    credentials={connectedCredentials}
                    idPrefix="posting-set-account"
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
              onClick={() => setIsCreateOpen(false)}
              size={ButtonSize.SM}
              variant={ButtonVariant.GHOST}
            />
            <Button
              isDisabled={
                isSaving ||
                label.trim().length === 0 ||
                selectedCredentialIds.length === 0
              }
              label={t('createSet')}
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
