'use client';

import { useBrand } from '@contexts/user/brand-context/brand-context';
import { hasOrganizationBillingHint } from '@genfeedai/config/license';
import { useRoutedOrganization } from '@genfeedai/contexts/user/organization-context/organization-context';
import { ButtonVariant, ComponentSize } from '@genfeedai/contracts';
import { APP_ROUTES } from '@genfeedai/contracts/constants';
import type { IByokProviderStatus } from '@genfeedai/contracts/interfaces';
import { hasByokAccess } from '@genfeedai/pricing';
import { useAuthedQuery } from '@hooks/auth/use-authed-query/use-authed-query';
import { useAuthedService } from '@hooks/auth/use-authed-service/use-authed-service';
import { useSettingsHref } from '@hooks/navigation/use-settings-href';
import { logger } from '@services/core/logger.service';
import { NotificationsService } from '@services/core/notifications.service';
import { OrganizationsService } from '@services/organization/organizations.service';
import { useQueryClient } from '@tanstack/react-query';
import BuyerOnly from '@ui/billing/buyer-only/BuyerOnly';
import { ListRowFrame } from '@ui/lists/list-row/ListRow';
import Loading from '@ui/loading/default/Loading';
import { Alert, AlertDescription, AlertTitle } from '@ui/primitives/alert';
import { Button } from '@ui/primitives/button';
import { Lock } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useCallback, useEffect, useMemo, useReducer, useRef } from 'react';
import DesktopServerSettings from '@/components/desktop/DesktopServerSettings';
import { useOptionalModalOrganizationScope } from '@/components/shell/modal-organization-scope.context';
import { summarizeMultiOrgByokProviders } from '@/features/settings/modal/multi-org-settings.util';
import type {
  IntegrationsAction,
  IntegrationsState,
} from '@/features/settings/props/integrations-content.props';
import { useIsDesktopClient } from '@/hooks/ui/use-is-desktop-client/use-is-desktop-client';
import ByokProviderRow, {
  ByokProviderKeyForm,
} from '../api-keys/byok-provider-row';

const BYOK_PROVIDERS_KEY = 'organization-byok-providers';
const ALL_ORG_BYOK_PROVIDERS_KEY = 'all-organizations-byok-providers';
const EMPTY_PROVIDER_STATUSES: IByokProviderStatus[] = [];

const initialState: IntegrationsState = {
  apiKeyInputs: {},
  apiSecretInputs: {},
  expandedProvider: null,
  removingProvider: null,
  savingProvider: null,
  validatingProvider: null,
};

function integrationsReducer(
  state: IntegrationsState,
  action: IntegrationsAction,
): IntegrationsState {
  switch (action.type) {
    case 'SET_EXPANDED_PROVIDER':
      return { ...state, expandedProvider: action.payload };
    case 'SET_API_KEY_INPUT':
      return {
        ...state,
        apiKeyInputs: {
          ...state.apiKeyInputs,
          [action.payload.provider]: action.payload.value,
        },
      };
    case 'SET_API_SECRET_INPUT':
      return {
        ...state,
        apiSecretInputs: {
          ...state.apiSecretInputs,
          [action.payload.provider]: action.payload.value,
        },
      };
    case 'SET_SAVING_PROVIDER':
      return { ...state, savingProvider: action.payload };
    case 'SET_VALIDATING_PROVIDER':
      return { ...state, validatingProvider: action.payload };
    case 'SET_REMOVING_PROVIDER':
      return { ...state, removingProvider: action.payload };
    case 'SAVE_SUCCESS':
      return {
        ...state,
        apiKeyInputs: {
          ...state.apiKeyInputs,
          [action.payload.provider]: '',
        },
        apiSecretInputs: {
          ...state.apiSecretInputs,
          [action.payload.provider]: '',
        },
        expandedProvider: null,
      };
    case 'SAVE_DONE':
      return { ...state, savingProvider: null, validatingProvider: null };
    default:
      return state;
  }
}

/**
 * Integrations: the providers an organization can bring its own key for
 * (OpenAI, Replicate, etc.; not Genfeed's own API keys), as a bordered list.
 * Adding or replacing a key opens its form in place above the list.
 */
export default function SettingsIntegrationsPage() {
  const translateText = useTranslations('pages.connectors.providers');
  const translateMultiOrg = useTranslations('common.settings.multiOrg');

  const translate = useTranslations('pages.settings.integrations');
  const { organizationId, isReady, settings } = useBrand();
  const { organizations } = useRoutedOrganization();
  const modalScope = useOptionalModalOrganizationScope();
  const isAllOrganizations = Boolean(modalScope?.isAllOrganizations);
  const targetOrganizations = modalScope?.organizations ?? organizations;
  const organization =
    organizations.find((entry) => entry.id === organizationId) ?? null;
  const settingsHref = useSettingsHref();
  const desktop = useIsDesktopClient();
  // Cosmetic mirror of the server gate in ByokService: billed deployments
  // include BYOK from Pro upward; self-hosted and desktop are never gated.
  const canAddKey =
    isAllOrganizations ||
    !hasOrganizationBillingHint() ||
    hasByokAccess(settings?.subscriptionTier);
  const [state, dispatch] = useReducer(integrationsReducer, initialState);
  const {
    expandedProvider,
    apiKeyInputs,
    apiSecretInputs,
    savingProvider,
    validatingProvider,
    removingProvider,
  } = state;

  const getOrganizationsService = useAuthedService(
    useCallback((token: string) => OrganizationsService.getInstance(token), []),
  );

  // Cached per viewer and organization: coming back to Integrations paints
  // the provider cards at once and refreshes them in the background.
  const queryClient = useQueryClient();
  const providersKey = [BYOK_PROVIDERS_KEY, organizationId ?? null] as const;
  const providersQuery = useAuthedQuery({
    enabled: !isAllOrganizations && Boolean(organizationId) && isReady,
    queryFn: (service, signal) =>
      service.getByokAllProviders(organizationId, signal),
    queryKey: providersKey,
    service: (token: string) => OrganizationsService.getInstance(token),
  });

  const allOrgIdsKey = useMemo(
    () => targetOrganizations.map((entry) => entry.id).join(','),
    [targetOrganizations],
  );
  const allProvidersKey = useMemo(
    () => [ALL_ORG_BYOK_PROVIDERS_KEY, allOrgIdsKey] as const,
    [allOrgIdsKey],
  );
  const allProvidersQuery = useAuthedQuery({
    enabled: isAllOrganizations && targetOrganizations.length > 1 && isReady,
    queryFn: async (service, signal) => {
      const results = await Promise.allSettled(
        targetOrganizations.map((org) =>
          service.getByokAllProviders(org.id, signal),
        ),
      );
      return results
        .filter(
          (result): result is PromiseFulfilledResult<IByokProviderStatus[]> =>
            result.status === 'fulfilled',
        )
        .map((result) => result.value);
    },
    queryKey: allProvidersKey,
    service: (token: string) => OrganizationsService.getInstance(token),
  });

  const multiOrgSummaries = useMemo(
    () =>
      isAllOrganizations
        ? summarizeMultiOrgByokProviders(allProvidersQuery.data ?? [])
        : [],
    [allProvidersQuery.data, isAllOrganizations],
  );
  const providerRows = useMemo(() => {
    const rows = isAllOrganizations
      ? multiOrgSummaries.map((summary) => ({
          isMixed: summary.isMixed,
          status: summary.status,
        }))
      : (providersQuery.data ?? EMPTY_PROVIDER_STATUSES).map((status) => ({
          isMixed: false,
          status,
        }));

    return [...rows].sort((left, right) =>
      left.status.label.localeCompare(right.status.label, undefined, {
        sensitivity: 'base',
      }),
    );
  }, [isAllOrganizations, multiOrgSummaries, providersQuery.data]);
  const editingStatus =
    providerRows.find((row) => row.status.provider === expandedProvider)
      ?.status ?? null;
  const isLoading = isAllOrganizations
    ? allProvidersQuery.isPending
    : providersQuery.isPending;
  const loadError = isAllOrganizations
    ? allProvidersQuery.error
    : providersQuery.error;
  const reportedLoadErrorRef = useRef<Error | null>(null);

  // use-effect-audit: ignore reports a failed load to the logger or a notification
  useEffect(() => {
    if (!loadError || reportedLoadErrorRef.current === loadError) {
      return;
    }
    reportedLoadErrorRef.current = loadError;
    logger.error('Failed to fetch BYOK statuses', loadError);
  }, [loadError]);

  async function applyProviderStatuses(statuses: IByokProviderStatus[]) {
    // A read still in flight would land the older statuses over this result.
    await queryClient.cancelQueries({ queryKey: providersKey });
    queryClient.setQueriesData<IByokProviderStatus[]>(
      { queryKey: providersKey },
      statuses,
    );
  }

  const handleValidateAndSave = async (
    provider: string,
    requiresSecret: boolean,
  ) => {
    const validationOrgId = organizationId || targetOrganizations[0]?.id;
    if (!validationOrgId) {
      return;
    }

    const apiKey = apiKeyInputs[provider]?.trim();
    const apiSecret = requiresSecret
      ? apiSecretInputs[provider]?.trim()
      : undefined;
    if (!apiKey || (requiresSecret && !apiSecret)) {
      return;
    }

    dispatch({ type: 'SET_VALIDATING_PROVIDER', payload: provider });
    try {
      const service = await getOrganizationsService();
      const validation = await service.validateByokProviderKey(
        validationOrgId,
        provider,
        apiKey,
        apiSecret,
      );

      if (!validation.isValid) {
        NotificationsService.getInstance().error(
          validation.error || 'Invalid API key',
        );
        dispatch({ type: 'SET_VALIDATING_PROVIDER', payload: null });
        return;
      }

      dispatch({ type: 'SET_VALIDATING_PROVIDER', payload: null });
      dispatch({ type: 'SET_SAVING_PROVIDER', payload: provider });

      if (isAllOrganizations && modalScope) {
        const outcome = await modalScope.confirmMultiOrgWrite({
          execute: (org) =>
            service.saveByokProviderKey(org.id, provider, apiKey, apiSecret),
          refreshSettingsCache: false,
        });
        if (!outcome.cancelled) {
          await queryClient.invalidateQueries({
            queryKey: [ALL_ORG_BYOK_PROVIDERS_KEY],
          });
          await queryClient.invalidateQueries({
            queryKey: [BYOK_PROVIDERS_KEY],
          });
          if (outcome.succeeded.length > 0) {
            dispatch({ type: 'SAVE_SUCCESS', payload: { provider } });
          }
        }
        return;
      }

      if (!organizationId) {
        return;
      }

      await service.saveByokProviderKey(
        organizationId,
        provider,
        apiKey,
        apiSecret,
      );
      const statuses = await service.getByokAllProviders(organizationId);
      const providerLabel = providerRows.find(
        (row) => row.status.provider === provider,
      )?.status.label;
      await applyProviderStatuses(statuses);
      dispatch({ type: 'SAVE_SUCCESS', payload: { provider } });
      NotificationsService.getInstance().success(
        `${providerLabel ?? 'Provider'} API key saved`,
      );
    } catch (error) {
      logger.error('Failed to save BYOK key', error);
      NotificationsService.getInstance().error('Failed to save API key');
    } finally {
      dispatch({ type: 'SAVE_DONE' });
    }
  };

  const handleRemoveKey = async (provider: string) => {
    if (isAllOrganizations && modalScope) {
      dispatch({ type: 'SET_REMOVING_PROVIDER', payload: provider });
      try {
        const service = await getOrganizationsService();
        const outcome = await modalScope.confirmMultiOrgWrite({
          execute: (org) => service.removeByokProviderKey(org.id, provider),
          refreshSettingsCache: false,
        });
        if (!outcome.cancelled) {
          await queryClient.invalidateQueries({
            queryKey: [ALL_ORG_BYOK_PROVIDERS_KEY],
          });
          await queryClient.invalidateQueries({
            queryKey: [BYOK_PROVIDERS_KEY],
          });
        }
      } finally {
        dispatch({ type: 'SET_REMOVING_PROVIDER', payload: null });
      }
      return;
    }

    if (!organizationId) {
      return;
    }
    dispatch({ type: 'SET_REMOVING_PROVIDER', payload: provider });
    try {
      const service = await getOrganizationsService();
      await service.removeByokProviderKey(organizationId, provider);
      const statuses = await service.getByokAllProviders(organizationId);
      const providerLabel = providerRows.find(
        (row) => row.status.provider === provider,
      )?.status.label;
      await applyProviderStatuses(statuses);
      NotificationsService.getInstance().success(
        `${providerLabel ?? 'Provider'} API key removed`,
      );
    } catch (error) {
      logger.error('Failed to remove BYOK key', error);
      NotificationsService.getInstance().error('Failed to remove API key');
    } finally {
      dispatch({ type: 'SET_REMOVING_PROVIDER', payload: null });
    }
  };

  return (
    <div className="space-y-4 pb-10">
      <h1 className="sr-only">{translateText('integrations')}</h1>

      {isAllOrganizations ? (
        <p
          className="text-sm text-muted-foreground"
          data-testid="multi-org-scope-summary"
        >
          {translateMultiOrg('scopeSummary', {
            count: targetOrganizations.length,
          })}
        </p>
      ) : null}

      {desktop ? <DesktopServerSettings /> : null}

      {!desktop && (!isReady || isLoading) ? (
        <Loading
          className="min-h-40"
          layout="block"
          size={ComponentSize.LG}
          tone="primary"
        />
      ) : null}

      {isReady && !canAddKey ? (
        <Alert icon={<Lock className="size-4" aria-hidden="true" />}>
          <AlertTitle>{translate('byokUpgrade.title')}</AlertTitle>
          <AlertDescription>
            <p>{translate('byokUpgrade.description')}</p>
            <div className="mt-4 flex flex-wrap gap-2">
              <BuyerOnly>
                <Button
                  asChild
                  variant={ButtonVariant.DEFAULT}
                  withWrapper={false}
                >
                  <Link href={settingsHref(APP_ROUTES.SETTINGS.SUBSCRIPTION)}>
                    {translate('byokUpgrade.action')}
                  </Link>
                </Button>
              </BuyerOnly>
            </div>
          </AlertDescription>
        </Alert>
      ) : null}

      {editingStatus ? (
        <ByokProviderKeyForm
          apiKeyValue={apiKeyInputs[editingStatus.provider] ?? ''}
          apiSecretValue={apiSecretInputs[editingStatus.provider] ?? ''}
          isSaving={savingProvider === editingStatus.provider}
          isValidating={validatingProvider === editingStatus.provider}
          key={editingStatus.provider}
          onApiKeyChange={(value) =>
            dispatch({
              type: 'SET_API_KEY_INPUT',
              payload: { provider: editingStatus.provider, value },
            })
          }
          onApiSecretChange={(value) =>
            dispatch({
              type: 'SET_API_SECRET_INPUT',
              payload: { provider: editingStatus.provider, value },
            })
          }
          onCancel={() =>
            dispatch({ type: 'SET_EXPANDED_PROVIDER', payload: null })
          }
          onValidateAndSave={() =>
            handleValidateAndSave(
              editingStatus.provider,
              editingStatus.requiresSecret || false,
            )
          }
          providerStatus={editingStatus}
        />
      ) : null}

      {isReady && !isLoading ? (
        <ListRowFrame data-testid="integrations-list">
          {providerRows.map(({ isMixed, status: providerStatus }) => (
            <ByokProviderRow
              canAddKey={canAddKey}
              isMixed={isMixed}
              isRemoving={removingProvider === providerStatus.provider}
              key={providerStatus.provider}
              onAddKey={() =>
                dispatch({
                  type: 'SET_EXPANDED_PROVIDER',
                  payload: providerStatus.provider,
                })
              }
              onRemoveKey={() => handleRemoveKey(providerStatus.provider)}
              organization={isAllOrganizations ? null : organization}
              providerStatus={providerStatus}
            />
          ))}
        </ListRowFrame>
      ) : null}
    </div>
  );
}
