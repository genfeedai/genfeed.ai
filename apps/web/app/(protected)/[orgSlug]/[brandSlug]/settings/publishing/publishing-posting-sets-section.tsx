import {
  ButtonSize,
  ButtonVariant,
  CardVariant,
  ComponentSize,
} from '@genfeedai/contracts';
import type { IPostingSet } from '@genfeedai/contracts/interfaces';
import { isRecord, readString } from '@genfeedai/utils/data/extract.util';
import { toConnectedAccount } from '@helpers/publisher/connected-account.helper';
import { useAuthedQuery } from '@hooks/auth/use-authed-query/use-authed-query';
import { useAuthedService } from '@hooks/auth/use-authed-service/use-authed-service';
import { POSTING_SETS_QUERY_KEY } from '@hooks/data/content/use-posting-sets/use-posting-sets';
import { PostingSetsService } from '@services/content/posting-sets.service';
import { logger } from '@services/core/logger.service';
import { NotificationsService } from '@services/core/notifications.service';
import { isCancelledRequest } from '@services/core/operation-error';
import { useQueryClient } from '@tanstack/react-query';
import Card from '@ui/card/Card';
import ConnectedAccount from '@ui/display/connected-account/ConnectedAccount';
import ConnectedAccountAvatar from '@ui/display/connected-account/ConnectedAccountAvatar';
import { getConnectedAccountText } from '@ui/display/connected-account/connected-account.util';
import PlatformBadge from '@ui/display/platform-badge/PlatformBadge';
import { SkeletonCard } from '@ui/display/skeleton/skeleton';
import { Badge } from '@ui/primitives/badge';
import { Button } from '@ui/primitives/button';
import { Input } from '@ui/primitives/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@ui/primitives/select';
import SettingsSection from '@ui/settings/SettingsSection';
import { useTranslations } from 'next-intl';
import { useCallback, useMemo, useState } from 'react';
import type { PublishingPostingSetsSectionProps } from '@/features/scheduler/props/posting-set-picker.props';
import { useBrandDetail } from '@/hooks/pages/use-brand-detail/use-brand-detail';
import { useNotifyOnLoadError } from '@/hooks/utils/use-notify-on-load-error/use-notify-on-load-error';

const EMPTY_POSTING_SETS: IPostingSet[] = [];
const POSTING_SET_SKELETON_KEYS = [
  'posting-set-skeleton-1',
  'posting-set-skeleton-2',
] as const;

/** A request the client or the API called off: nothing to report. */
function isCancelledLoad(error: unknown): boolean {
  return (
    isCancelledRequest(error) ||
    (error instanceof Error && error.name === 'AbortError')
  );
}

export default function PublishingPostingSetsSection({
  brandId,
  timezone,
}: PublishingPostingSetsSectionProps) {
  const translate = useTranslations(
    'pages.brandPublishingSettings.postingSets',
  );

  const notifications = NotificationsService.getInstance();
  const { brand } = useBrandDetail();
  const getPostingSetsService = useAuthedService((token: string) =>
    PostingSetsService.getInstance(token),
  );

  const connectedCredentials = useMemo(
    () =>
      (brand?.credentials ?? []).filter(
        (credential) => credential.isConnected && credential.id,
      ),
    [brand?.credentials],
  );

  const queryClient = useQueryClient();
  const [isSaving, setIsSaving] = useState(false);
  const [newLabel, setNewLabel] = useState('');
  const [selectedCredentialIds, setSelectedCredentialIds] = useState<string[]>(
    [],
  );
  const [previewBySetId, setPreviewBySetId] = useState<
    Record<string, Array<{ credentialId: string; platform: string }>>
  >({});

  // Cached per brand, under the shared posting-sets key: coming back to
  // Publishing paints the sets at once while they refresh, and a change here
  // also refreshes the posting-set picker.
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
  const {
    error: loadError,
    errorUpdatedAt,
    isPending: isLoading,
  } = postingSetsQuery;
  const hasLoadFailed = loadError !== null && !isCancelledLoad(loadError);
  const postingSets = postingSetsQuery.data ?? EMPTY_POSTING_SETS;

  useNotifyOnLoadError({
    errorUpdatedAt,
    hasError: hasLoadFailed,
    notify: () => notifications.error('Failed to load posting sets'),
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

  const toggleCredential = useCallback((credentialId: string) => {
    setSelectedCredentialIds((previous) =>
      previous.includes(credentialId)
        ? previous.filter((id) => id !== credentialId)
        : [...previous, credentialId],
    );
  }, []);

  const handleCreate = useCallback(async () => {
    const label = newLabel.trim();
    if (!brandId || !label || selectedCredentialIds.length === 0) {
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
        label,
        targets: selected.map((credential, index) => ({
          credentialId: credential.id,
          order: index,
          platform: credential.platform,
          targetKey: `${String(credential.platform).toLowerCase()}:${credential.id}`,
        })),
      });
      updateCachedSets((current) => [created, ...current]);
      setNewLabel('');
      setSelectedCredentialIds([]);
      notifications.success('Posting set created');
    } catch (error) {
      logger.error('Failed to create posting set', error);
      notifications.error('Failed to create posting set');
    } finally {
      setIsSaving(false);
    }
  }, [
    brandId,
    connectedCredentials,
    getPostingSetsService,
    newLabel,
    notifications,
    selectedCredentialIds,
    updateCachedSets,
  ]);

  const handleDelete = useCallback(
    async (postingSetId: string) => {
      try {
        const service = await getPostingSetsService();
        await service.delete(postingSetId);
        updateCachedSets((current) =>
          current.filter((set) => set.id !== postingSetId),
        );
        notifications.success('Posting set deleted');
      } catch (error) {
        logger.error('Failed to delete posting set', error);
        notifications.error('Failed to delete posting set');
      }
    },
    [getPostingSetsService, notifications, updateCachedSets],
  );

  const handleExpand = useCallback(
    async (postingSetId: string) => {
      try {
        const service = await getPostingSetsService();
        const result = await service.expand(postingSetId, { timezone });
        const preview = result.targets.flatMap((item) => {
          if (!isRecord(item)) {
            return [];
          }
          const credentialId = readString(item.credentialId);
          const platform = readString(item.platform);
          if (!credentialId || !platform) {
            return [];
          }
          return [{ credentialId, platform: platform.toLowerCase() }];
        });
        setPreviewBySetId((previous) => ({
          ...previous,
          [postingSetId]: preview,
        }));
      } catch (error) {
        logger.error('Failed to expand posting set', error);
        notifications.error('Failed to preview posting set');
      }
    },
    [getPostingSetsService, notifications, timezone],
  );

  return (
    <SettingsSection title={translate('postingSets')}>
      {isLoading ? (
        <div className="space-y-3">
          {POSTING_SET_SKELETON_KEYS.map((key) => (
            <SkeletonCard
              key={key}
              label={translate('loadingPostingSet')}
              showActions={false}
              showDescription={false}
              showImage={false}
            />
          ))}
        </div>
      ) : postingSets.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          {translate('noPostingSetsYetCreate')}
        </p>
      ) : (
        <div className="space-y-3">
          {postingSets.map((postingSet) => {
            const unhealthy = (postingSet.validation?.targets ?? []).filter(
              (target) => target.state !== 'valid',
            );
            const preview = previewBySetId[postingSet.id] ?? [];
            return (
              <Card variant={CardVariant.INSET} key={postingSet.id}>
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <p className="text-sm font-medium">{postingSet.label}</p>
                    <p className="text-xs text-muted-foreground">
                      {translate('targetCount', {
                        count: postingSet.targets.length,
                      })}
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <Button
                      label={translate('expandPreview')}
                      size={ButtonSize.SM}
                      variant={ButtonVariant.SECONDARY}
                      withWrapper={false}
                      onClick={() => {
                        void handleExpand(postingSet.id);
                      }}
                    />
                    <Button
                      label={translate('delete')}
                      size={ButtonSize.SM}
                      variant={ButtonVariant.SECONDARY}
                      withWrapper={false}
                      onClick={() => {
                        void handleDelete(postingSet.id);
                      }}
                    />
                  </div>
                </div>
                {unhealthy.length > 0 ? (
                  <div className="flex flex-wrap gap-2">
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
                  </div>
                ) : null}
                {preview.length > 0 ? (
                  <ul className="space-y-1 text-xs text-muted-foreground">
                    {preview.map((target) => {
                      const credential = connectedCredentials.find(
                        (item) => item.id === target.credentialId,
                      );
                      return (
                        <li
                          key={`${target.credentialId}-${target.platform}`}
                          className="flex items-center gap-2"
                        >
                          {credential ? (
                            <ConnectedAccount
                              account={toConnectedAccount(credential)}
                              size="xs"
                            />
                          ) : (
                            <PlatformBadge
                              platform={target.platform}
                              size={ComponentSize.SM}
                            />
                          )}
                        </li>
                      );
                    })}
                  </ul>
                ) : null}
              </Card>
            );
          })}
        </div>
      )}

      <div className="flex flex-col gap-3">
        <p className="text-sm font-medium text-foreground">
          {translate('createPostingSet')}
        </p>
        <Input
          aria-label={translate('newPostingSetLabel')}
          placeholder={translate('setLabel')}
          value={newLabel}
          onChange={(event) => setNewLabel(event.target.value)}
        />
        {connectedCredentials.length === 0 ? (
          <p className="text-xs text-muted-foreground">
            {translate('connectASocialAccountTo')}
          </p>
        ) : (
          <Select
            value={selectedCredentialIds[0]}
            onValueChange={(value) => toggleCredential(value)}
          >
            <SelectTrigger aria-label={translate('addAccountToPostingSet')}>
              <SelectValue placeholder={translate('addAConnectedAccount')} />
            </SelectTrigger>
            <SelectContent>
              {connectedCredentials.map((credential) => (
                <SelectItem key={credential.id} value={credential.id}>
                  <ConnectedAccount
                    account={toConnectedAccount(credential)}
                    size="xs"
                  />
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
        {selectedCredentialIds.length > 0 ? (
          <div className="flex flex-wrap gap-2">
            {selectedCredentialIds.map((credentialId) => {
              const credential = connectedCredentials.find(
                (item) => item.id === credentialId,
              );
              return (
                <Button
                  key={credentialId}
                  icon={
                    credential ? (
                      <ConnectedAccountAvatar
                        account={toConnectedAccount(credential)}
                        size="xs"
                      />
                    ) : undefined
                  }
                  label={
                    credential
                      ? getConnectedAccountText(toConnectedAccount(credential))
                          .primary
                      : credentialId
                  }
                  size={ButtonSize.SM}
                  variant={ButtonVariant.SECONDARY}
                  withWrapper={false}
                  onClick={() => toggleCredential(credentialId)}
                />
              );
            })}
          </div>
        ) : null}
        <div className="flex justify-end">
          <Button
            isDisabled={
              isSaving ||
              newLabel.trim().length === 0 ||
              selectedCredentialIds.length === 0
            }
            withWrapper={false}
            onClick={() => {
              void handleCreate();
            }}
          >
            {isSaving ? 'Saving…' : 'Create set'}
          </Button>
        </div>
      </div>
    </SettingsSection>
  );
}
