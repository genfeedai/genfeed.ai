'use client';

import { useBrand } from '@contexts/user/brand-context/brand-context';
import { isBetterAuthEnabled } from '@genfeedai/auth-client';
import { isSelfHostedDeployment } from '@genfeedai/config/deployment';
import { useRoutedOrganization } from '@genfeedai/contexts/user/organization-context/organization-context';
import { ButtonSize, ButtonVariant, ComponentSize } from '@genfeedai/contracts';
import {
  applyApiKeyPermissionLevel,
  MAX_ACTIVE_API_KEYS_PER_USER,
  resolveApiKeyPermissionLevels,
  resolveApiKeyPermissionScopes,
} from '@genfeedai/contracts/constants';
import type {
  ApiKeyPermissionLevel,
  IPagedItems,
} from '@genfeedai/contracts/interfaces';
import { formatShortDate } from '@genfeedai/helpers/formatting/date/short-date.helper';
import { useRouteParams } from '@genfeedai/hooks/navigation/use-route-params';
import { ApiKey } from '@genfeedai/models/auth/api-key.model';
import type { FilterMenuFacet } from '@genfeedai/props/ui/forms/filter-menu.props';
import { updateCachedQueries } from '@hooks/auth/update-cached-queries/update-cached-queries';
import { useAuthIdentity } from '@hooks/auth/use-auth-identity/use-auth-identity';
import { useAuthedService } from '@hooks/auth/use-authed-service/use-authed-service';
import { usePagedAuthedQuery } from '@hooks/auth/use-paged-authed-query/use-paged-authed-query';
import { useRefreshScope } from '@hooks/auth/use-refresh-scope/use-refresh-scope';
import { logger } from '@services/core/logger.service';
import { NotificationsService } from '@services/core/notifications.service';
import { isCancelledRequest } from '@services/core/operation-error';
import { ApiKeysService } from '@services/management/api-keys.service';
import { useQueryClient } from '@tanstack/react-query';
import ButtonRefresh from '@ui/buttons/refresh/button-refresh/ButtonRefresh';
import SearchField from '@ui/content/search-field/SearchField';
import AppTable from '@ui/display/table/Table';
import Container from '@ui/layout/container/Container';
import SubbarControls from '@ui/layout/subbar-controls/SubbarControls';
import Loading from '@ui/loading/default/Loading';
import FilterMenu from '@ui/navigation/filter-menu/FilterMenu';
import { Badge } from '@ui/primitives/badge';
import { Button } from '@ui/primitives/button';
import { Brush, Key, Plus } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ConnectorsModalTrail } from '@/features/connectors/modal/connectors-modal-trail.context';
import type {
  AuthorizedApiKeysContentProps,
  ProductApiKeyForm,
  ProductPlainKey,
} from '@/features/settings/props/api-keys-content.props';
import { organizationApiKeysQueryKey } from '@/lib/constants/api-keys-query-keys';
import ApiKeyCleanupDialog from './api-key-cleanup-dialog';
import ApiKeyCreateDialog from './api-key-create-dialog';
import { isApiKeyLimitReached } from './api-key-create-error';
import ApiKeyPanel from './api-key-panel';
import ApiKeyRevealDialog from './api-key-reveal-dialog';
import ApiKeyRevokeDialog from './api-key-revoke-dialog';
import ApiKeyRotateDialog from './api-key-rotate-dialog';
import {
  type ApiKeyStatus,
  countGrantedResources,
  formatApiKeyTail,
  getApiKeyStaleReason,
  getApiKeyStatus,
  matchApiKeyPreset,
} from './api-keys.util';

const STATUS_VARIANT = {
  active: 'success',
  expired: 'destructive',
  expiring: 'warning',
} as const;
const STATUS_VALUES: readonly ApiKeyStatus[] = [
  'active',
  'expiring',
  'expired',
];
const EMPTY_API_KEYS: ApiKey[] = [];
// The cap is 10 active keys per user, so one request holds the whole list.
const API_KEYS_PAGE_SIZE = 100;

function parseCommaSeparated(value: string): string[] | undefined {
  const items = value
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);

  return items.length > 0 ? items : undefined;
}

function parseExpiresAt(value: string): string | undefined {
  if (!value) {
    return undefined;
  }

  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return undefined;
  }

  return date.toISOString();
}

function apiKeysQueryKey(
  organizationId: string,
  isKeylessSelfHosted: boolean,
  sessionId: string | null | undefined,
) {
  return [
    ...organizationApiKeysQueryKey(organizationId),
    isKeylessSelfHosted ? 'keyless' : 'organization',
    sessionId ?? null,
  ] as const;
}

function getVisibleKey(apiKey: ApiKey): string | undefined {
  return apiKey.key ?? apiKey.token;
}

function resolveLevels(apiKey: ApiKey) {
  return resolveApiKeyPermissionLevels(apiKey.scopes);
}

export default function SettingsApiKeysPage() {
  const { organizationId, isReady } = useBrand();
  const {
    status,
    isRouteConfirmed,
    confirmedOrganizationId,
    confirmedOrganizationSlug,
  } = useRoutedOrganization();
  const { sessionId, userId, orgId } = useAuthIdentity();
  const { orgSlug } = useRouteParams<{ orgSlug: string }>();
  const isKeylessSelfHosted =
    isSelfHostedDeployment() && !isBetterAuthEnabled();
  const isAuthorized =
    isKeylessSelfHosted ||
    (status === 'matched' &&
      isRouteConfirmed &&
      Boolean(confirmedOrganizationId) &&
      orgSlug === confirmedOrganizationSlug &&
      organizationId === confirmedOrganizationId);
  if (!isReady || !organizationId || !isAuthorized) return null;
  const authorizedOrganizationId = isKeylessSelfHosted
    ? organizationId
    : confirmedOrganizationId;
  if (!authorizedOrganizationId) return null;
  return (
    <AuthorizedApiKeysContent
      key={JSON.stringify([
        authorizedOrganizationId,
        sessionId,
        userId,
        orgId,
        isKeylessSelfHosted,
      ])}
      organizationId={authorizedOrganizationId}
      isKeylessSelfHosted={isKeylessSelfHosted}
    />
  );
}

function AuthorizedApiKeysContent({
  organizationId,
  isKeylessSelfHosted,
}: AuthorizedApiKeysContentProps) {
  const translate = useTranslations('common.settings.apiKeys');
  const { brands, isReady } = useBrand();
  const loadErrorMessage = translate('errors.load');

  const [plainKey, setPlainKey] = useState<ProductPlainKey | null>(null);
  const [dialog, setDialog] = useState<
    | { type: 'create' }
    | { type: 'rotate'; apiKey: ApiKey }
    | { type: 'cleanup' }
    | { type: 'revoke'; apiKey: ApiKey }
    | null
  >(null);
  // The key whose page is open in place of the table.
  const [openKeyId, setOpenKeyId] = useState<string | null>(null);
  const [isCreating, setIsCreating] = useState(false);
  const [isCleaning, setIsCleaning] = useState(false);
  const [mutatingKeyId, setMutatingKeyId] = useState<string | null>(null);
  // The levels a permission save is writing, per key. Held here rather than in
  // the panel, which remounts (Rotate, Revoke, a refetch) while a save runs.
  const [pendingLevels, setPendingLevels] = useState<
    Readonly<Record<string, Record<string, ApiKeyPermissionLevel>>>
  >({});
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<string[]>([]);
  const [accessFilter, setAccessFilter] = useState<string[]>([]);
  const queryClient = useQueryClient();
  const getApiKeysService = useAuthedService(
    useCallback(
      (token: string) =>
        isKeylessSelfHosted
          ? ApiKeysService.getInstance(token)
          : ApiKeysService.forOrganization(token, organizationId),
      [isKeylessSelfHosted, organizationId],
    ),
  );
  const lifecycleRef = useRef({ active: true, generation: 0 });
  const scopedServicesRef = useRef(new Set<ApiKeysService>());

  // use-effect-audit: ignore cancels pending requests when the page unmounts
  useEffect(() => {
    lifecycleRef.current.active = true;
    return () => {
      lifecycleRef.current.active = false;
      lifecycleRef.current.generation += 1;
      if (!isKeylessSelfHosted) {
        for (const service of scopedServicesRef.current)
          service.cancelPendingRequests();
      }
      scopedServicesRef.current.clear();
    };
  }, [isKeylessSelfHosted]);

  const currentOperation = useCallback(() => {
    const generation = lifecycleRef.current.generation;
    return () =>
      lifecycleRef.current.active &&
      lifecycleRef.current.generation === generation;
  }, []);

  const acquireService = useCallback(
    async (isCurrent: () => boolean) => {
      if (!isCurrent()) return null;
      const service = await getApiKeysService();
      if (!isCurrent()) {
        if (!isKeylessSelfHosted) service.cancelPendingRequests();
        return null;
      }
      if (!isKeylessSelfHosted) scopedServicesRef.current.add(service);
      return service;
    },
    [getApiKeysService, isKeylessSelfHosted],
  );

  // The key list (labels, scopes, last use, the last 4 characters; never the
  // key) reads through React Query, so coming back to the page paints the
  // cached list at once and refreshes it in the background. A key shown once
  // after create or rotate stays in local state only and is never cached.
  const { sessionId } = useAuthIdentity();
  const scopeKey = apiKeysQueryKey(
    organizationId,
    isKeylessSelfHosted,
    sessionId,
  );
  const keysQuery = usePagedAuthedQuery<ApiKeysService, ApiKey>({
    enabled: isReady,
    keepPreviousDataWithin: scopeKey,
    queryFn: async (service, signal) => {
      // A read superseded while it waited for its token never dispatches.
      signal.throwIfAborted();
      return service.findAllPage(
        { limit: API_KEYS_PAGE_SIZE, page: 1 },
        signal,
      );
    },
    queryKey: [...scopeKey, { page: 1 }],
    service: (token: string) =>
      isKeylessSelfHosted
        ? ApiKeysService.getInstance(token)
        : ApiKeysService.forOrganization(token, organizationId),
  });
  const keysPage = keysQuery.data;
  const apiKeys = keysPage?.items ?? EMPTY_API_KEYS;
  const keysError = keysQuery.error;

  // use-effect-audit: ignore reports a failed load to the logger or a notification
  useEffect(() => {
    if (!keysError || isCancelledRequest(keysError)) return;
    logger.error('Failed to fetch Genfeed API keys', keysError);
    NotificationsService.getInstance().error(loadErrorMessage);
  }, [loadErrorMessage, keysError]);

  // A read still in flight (even the first one) is cancelled first, so a list
  // read before a create or revoke can never land after it. The Connect
  // Genfeed key list shares the prefix and refreshes with it.
  const refreshApiKeys = useRefreshScope(
    organizationApiKeysQueryKey(organizationId),
  );

  const handleCreate = async (form: ProductApiKeyForm) => {
    const isCurrent = currentOperation();
    if (!isCurrent()) return;
    const scopes = resolveApiKeyPermissionScopes(form.permissionLevels);
    if (scopes.length === 0) return;

    setIsCreating(true);
    try {
      const service = await acquireService(isCurrent);
      if (!service || !isCurrent()) return;
      const apiKey = await service.createApiKey({
        allowedIps: parseCommaSeparated(form.allowedIps),
        description: form.description.trim() || undefined,
        expiresAt: parseExpiresAt(form.expiresAt),
        label: form.label.trim(),
        rateLimit: form.rateLimit
          ? Number.parseInt(form.rateLimit, 10)
          : undefined,
        scopes,
        ...(form.brandId
          ? {
              allowedBrandIds: [form.brandId],
              defaultBrandId: form.brandId,
            }
          : {}),
      });
      if (!isCurrent()) return;
      const key = getVisibleKey(apiKey);

      setDialog(null);
      if (key) {
        setPlainKey({
          key,
          label: apiKey.label ?? form.label.trim(),
          title: translate('reveal.created'),
        });
      }

      await refreshApiKeys();
      if (!isCurrent()) return;
      NotificationsService.getInstance().success(translate('success.created'));
    } catch (error) {
      if (!isCurrent() || isCancelledRequest(error)) return;
      if (isApiKeyLimitReached(error)) {
        NotificationsService.getInstance().error(error.message);
        return;
      }
      logger.error('Failed to create Genfeed API key', error);
      NotificationsService.getInstance().error(translate('errors.create'));
    } finally {
      if (isCurrent()) setIsCreating(false);
    }
  };

  const handleRotate = async (apiKey: ApiKey) => {
    const isCurrent = currentOperation();
    if (!isCurrent()) return;
    setMutatingKeyId(apiKey.id);
    try {
      const service = await acquireService(isCurrent);
      if (!service || !isCurrent()) return;
      const rotatedKey = await service.rotateApiKey(apiKey.id);
      if (!isCurrent()) return;
      const key = getVisibleKey(rotatedKey);

      setDialog(null);
      setOpenKeyId(null);
      if (key) {
        setPlainKey({
          key,
          label: rotatedKey.label ?? apiKey.label ?? translate('list.untitled'),
          title: translate('reveal.rotated'),
        });
      }

      await refreshApiKeys();
      if (!isCurrent()) return;
      NotificationsService.getInstance().success(translate('success.rotated'));
    } catch (error) {
      if (!isCurrent() || isCancelledRequest(error)) return;
      logger.error('Failed to rotate Genfeed API key', error);
      NotificationsService.getInstance().error(translate('errors.rotate'));
    } finally {
      if (isCurrent()) setMutatingKeyId(null);
    }
  };

  const removeFromCache = (ids: readonly string[]) =>
    // Off the cached pages at once: if the refresh fails, a revoked row must
    // not stay on screen with working Rotate and Revoke buttons.
    updateCachedQueries<IPagedItems<ApiKey>>(
      queryClient,
      { queryKey: scopeKey },
      (current) => ({
        ...current,
        items: current.items.filter((item) => !ids.includes(item.id)),
      }),
    );

  const handleRevoke = async (apiKey: ApiKey) => {
    const isCurrent = currentOperation();
    if (!isCurrent()) return;
    setMutatingKeyId(apiKey.id);
    try {
      const service = await acquireService(isCurrent);
      if (!service || !isCurrent()) return;
      await service.revokeApiKey(apiKey.id);
      if (!isCurrent()) return;
      setDialog(null);
      setOpenKeyId(null);
      await removeFromCache([apiKey.id]);
      await refreshApiKeys();
      if (!isCurrent()) return;
      NotificationsService.getInstance().success(translate('success.revoked'));
    } catch (error) {
      if (!isCurrent() || isCancelledRequest(error)) return;
      logger.error('Failed to revoke Genfeed API key', error);
      NotificationsService.getInstance().error(translate('errors.revoke'));
    } finally {
      if (isCurrent()) setMutatingKeyId(null);
    }
  };

  const confirmRevoke = (apiKey: ApiKey) =>
    setDialog({ apiKey, type: 'revoke' });

  // The API revokes one key per call; a failed one stays in the list.
  const handleRevokeMany = async (ids: string[]) => {
    const isCurrent = currentOperation();
    if (!isCurrent() || ids.length === 0) return;
    setIsCleaning(true);
    try {
      const service = await acquireService(isCurrent);
      if (!service || !isCurrent()) return;
      const results = await Promise.allSettled(
        ids.map((id) => service.revokeApiKey(id)),
      );
      if (!isCurrent()) return;
      const revokedIds = ids.filter(
        (_, index) => results[index].status === 'fulfilled',
      );
      await removeFromCache(revokedIds);
      setDialog(null);
      setOpenKeyId(null);
      await refreshApiKeys();
      if (!isCurrent()) return;
      if (revokedIds.length === ids.length) {
        NotificationsService.getInstance().success(
          translate('success.revokedMany', { count: revokedIds.length }),
        );
      } else {
        logger.error('Failed to revoke some Genfeed API keys', results);
        NotificationsService.getInstance().error(
          translate('errors.revokeSome', {
            failed: ids.length - revokedIds.length,
          }),
        );
      }
    } catch (error) {
      if (!isCurrent() || isCancelledRequest(error)) return;
      logger.error('Failed to revoke Genfeed API keys', error);
      NotificationsService.getInstance().error(translate('errors.revoke'));
    } finally {
      if (isCurrent()) setIsCleaning(false);
    }
  };

  // One toggle changes one resource. Every other scope is kept as it is, so an
  // edit never widens a key or drops a privileged scope an admin gave it.
  const handleLevelChange = async (
    apiKey: ApiKey,
    resourceId: string,
    level: ApiKeyPermissionLevel,
  ) => {
    const isCurrent = currentOperation();
    // One save per key at a time: a second change would be computed from
    // scopes the first save is about to replace.
    if (!isCurrent() || pendingLevels[apiKey.id]) return;
    const scopes = applyApiKeyPermissionLevel(apiKey.scopes, resourceId, level);
    if (scopes.length === 0) {
      NotificationsService.getInstance().error(
        translate('errors.noPermission'),
      );
      return;
    }

    setPendingLevels((current) => ({
      ...current,
      [apiKey.id]: {
        ...resolveApiKeyPermissionLevels(apiKey.scopes),
        [resourceId]: level,
      },
    }));
    try {
      const service = await acquireService(isCurrent);
      if (!service || !isCurrent()) return;
      await service.patch(apiKey.id, { scopes });
      if (!isCurrent()) return;
      // Into the cached pages before the lock lifts: if the refresh fails or a
      // later refresh cancels it, the next change still starts from what was
      // saved, never from the scopes this save replaced.
      await updateCachedQueries<IPagedItems<ApiKey>>(
        queryClient,
        { queryKey: scopeKey },
        (current) => ({
          ...current,
          items: current.items.map((item) =>
            item.id === apiKey.id ? new ApiKey({ ...item, scopes }) : item,
          ),
        }),
      );
      await refreshApiKeys();
    } catch (error) {
      if (!isCurrent() || isCancelledRequest(error)) return;
      logger.error('Failed to update Genfeed API key permissions', error);
      NotificationsService.getInstance().error(translate('errors.update'));
    } finally {
      // Saved, the refetched scopes show the new level; failed, the saved one.
      setPendingLevels(({ [apiKey.id]: _settled, ...rest }) => rest);
    }
  };

  const rows = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return apiKeys.filter((apiKey) => {
      if (
        needle &&
        !`${apiKey.label ?? ''} ${apiKey.description ?? ''}`
          .toLowerCase()
          .includes(needle)
      ) {
        return false;
      }
      if (
        statusFilter.length > 0 &&
        !statusFilter.includes(getApiKeyStatus(apiKey))
      ) {
        return false;
      }
      if (accessFilter.length > 0) {
        const preset = matchApiKeyPreset(resolveLevels(apiKey)) ?? 'custom';
        if (!accessFilter.includes(preset)) return false;
      }
      return true;
    });
  }, [accessFilter, apiKeys, search, statusFilter]);

  // A key, its form or its new secret opens as a page in place of the table,
  // named in the Connectors modal's breadcrumb: never a dialog over the modal.
  // The modal hides the search and Create key while a page is open.
  const openKey = apiKeys.find((apiKey) => apiKey.id === openKeyId) ?? null;
  const keyLabel = (apiKey: ApiKey) =>
    apiKey.label ?? translate('list.untitled');
  const trail = plainKey
    ? [{ label: plainKey.label }]
    : dialog?.type === 'create'
      ? [{ label: translate('actions.create') }]
      : dialog?.type === 'cleanup'
        ? [{ label: translate('actions.cleanUp') }]
        : dialog?.type === 'rotate' || dialog?.type === 'revoke'
          ? [{ label: keyLabel(dialog.apiKey) }]
          : openKey
            ? [{ label: keyLabel(openKey) }]
            : [];
  const closeSubPage = () => {
    setPlainKey(null);
    setDialog(null);
    setOpenKeyId(null);
  };

  if (!isReady) {
    return (
      <Loading
        className="min-h-40"
        layout="block"
        size={ComponentSize.LG}
        tone="primary"
      />
    );
  }

  const isFull = apiKeys.length >= MAX_ACTIVE_API_KEYS_PER_USER;
  const staleCount = apiKeys.filter(
    (apiKey) => getApiKeyStaleReason(apiKey) !== null,
  ).length;

  const facets: FilterMenuFacet[] = [
    {
      key: 'status',
      label: translate('columns.status'),
      onChange: setStatusFilter,
      options: STATUS_VALUES.map((value) => ({
        label: translate(`status.${value}`),
        value,
      })),
      selection: 'multiple',
      values: statusFilter,
    },
    {
      key: 'access',
      label: translate('columns.access'),
      onChange: setAccessFilter,
      options: (['mcp', 'content', 'read', 'custom'] as const).map((value) => ({
        label:
          value === 'custom'
            ? translate('presets.customFilter')
            : translate(`presets.${value}`),
        value,
      })),
      selection: 'multiple',
      values: accessFilter,
    },
  ];

  const subPage = plainKey ? (
    <ApiKeyRevealDialog
      label={plainKey.label}
      onClose={() => setPlainKey(null)}
      secret={plainKey.key}
      title={plainKey.title}
    />
  ) : dialog?.type === 'create' ? (
    <ApiKeyCreateDialog
      brands={brands}
      isCreating={isCreating}
      onClose={() => setDialog(null)}
      onCreate={handleCreate}
    />
  ) : dialog?.type === 'rotate' ? (
    <ApiKeyRotateDialog
      apiKey={dialog.apiKey}
      isRotating={mutatingKeyId === dialog.apiKey.id}
      onCancel={() => setDialog(null)}
      onConfirm={() => void handleRotate(dialog.apiKey)}
    />
  ) : dialog?.type === 'revoke' ? (
    <ApiKeyRevokeDialog
      apiKey={dialog.apiKey}
      isRevoking={mutatingKeyId === dialog.apiKey.id}
      onCancel={() => setDialog(null)}
      onConfirm={() => void handleRevoke(dialog.apiKey)}
    />
  ) : dialog?.type === 'cleanup' ? (
    <ApiKeyCleanupDialog
      apiKeys={apiKeys}
      isRevoking={isCleaning}
      onClose={() => setDialog(null)}
      onRevoke={(ids) => void handleRevokeMany(ids)}
    />
  ) : openKey ? (
    <ApiKeyPanel
      apiKey={openKey}
      brands={brands}
      isMutating={mutatingKeyId === openKey.id}
      key={openKey.id}
      onLevelChange={(apiKey, resourceId, level) =>
        void handleLevelChange(apiKey, resourceId, level)
      }
      pendingLevels={pendingLevels[openKey.id]}
      onRevoke={confirmRevoke}
      onRotate={(target) => setDialog({ apiKey: target, type: 'rotate' })}
    />
  ) : null;

  return (
    <Container
      icon={Key}
      label={translate('title')}
      leading={
        <SearchField
          ariaLabel={translate('actions.search')}
          onSearch={setSearch}
          placeholder={translate('actions.search')}
          value={search}
        >
          <FilterMenu
            facets={facets}
            isAttached
            onClear={() => {
              setStatusFilter([]);
              setAccessFilter([]);
            }}
          />
        </SearchField>
      }
      moduleChrome
      refresh={
        <ButtonRefresh
          isRefreshing={keysQuery.isFetching}
          onClick={() => {
            void refreshApiKeys();
          }}
        />
      }
      right={
        <SubbarControls
          primaryAction={
            <Button
              icon={<Plus className="size-4" />}
              isDisabled={isFull}
              label={translate('actions.create')}
              onClick={() => setDialog({ type: 'create' })}
              size={ButtonSize.SM}
            />
          }
          secondaryActions={
            <Button
              icon={<Brush className="size-4" />}
              label={
                staleCount > 0
                  ? translate('actions.cleanUpCount', { count: staleCount })
                  : translate('actions.cleanUp')
              }
              onClick={() => setDialog({ type: 'cleanup' })}
              size={ButtonSize.SM}
              variant={ButtonVariant.SECONDARY}
            />
          }
        />
      }
      titleVisibility="sr-only"
    >
      <ConnectorsModalTrail onBack={closeSubPage} trail={trail} />
      {subPage ?? (
        <>
          <AppTable<ApiKey>
            columns={[
              {
                header: translate('columns.name'),
                key: 'label',
                render: (apiKey) => (
                  <span className="font-medium">
                    {apiKey.label ?? translate('list.untitled')}
                  </span>
                ),
                sortValue: (apiKey) => apiKey.label ?? '',
                // The key's tail sits under its name: no description, no Key column.
                subtext: (apiKey) => (
                  <code className="font-mono text-xs">
                    {formatApiKeyTail(apiKey.keyLastFour)}
                  </code>
                ),
              },
              {
                header: translate('columns.access'),
                key: 'scopes',
                render: (apiKey) => {
                  const levels = resolveLevels(apiKey);
                  const preset = matchApiKeyPreset(levels);
                  return (
                    <Badge variant="secondary">
                      {preset
                        ? translate(`presets.${preset}`)
                        : translate('presets.custom', {
                            count: countGrantedResources(levels),
                          })}
                    </Badge>
                  );
                },
                sortable: false,
              },
              {
                header: translate('columns.lastUsed'),
                key: 'lastUsedAt',
                render: (apiKey) => (
                  <span className="text-sm">
                    {formatShortDate(apiKey.lastUsedAt) ||
                      translate('list.never')}
                  </span>
                ),
                sortable: false,
              },
              {
                header: translate('columns.status'),
                key: 'status',
                render: (apiKey) => {
                  const status = getApiKeyStatus(apiKey);
                  return (
                    <Badge variant={STATUS_VARIANT[status]}>
                      {translate(`status.${status}`)}
                    </Badge>
                  );
                },
                sortable: false,
              },
            ]}
            empty={{
              action: {
                label: translate('actions.create'),
                onClick: () => setDialog({ type: 'create' }),
              },
              description: translate('empty.description'),
              icon: Key,
              title: translate(
                apiKeys.length === 0 ? 'empty.title' : 'empty.noMatch',
              ),
            }}
            getRowKey={(apiKey) => apiKey.id}
            isLoading={keysQuery.isPending}
            items={rows}
            onRowClick={(apiKey) => setOpenKeyId(apiKey.id)}
          />
          <p className="mt-4 text-xs text-muted-foreground">
            {isFull
              ? translate('list.countFull', {
                  count: apiKeys.length,
                  max: MAX_ACTIVE_API_KEYS_PER_USER,
                })
              : translate('list.count', {
                  count: apiKeys.length,
                  max: MAX_ACTIVE_API_KEYS_PER_USER,
                })}
          </p>
        </>
      )}
    </Container>
  );
}
