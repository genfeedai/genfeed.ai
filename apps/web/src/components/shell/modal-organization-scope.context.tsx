'use client';

import { clearClientProtectedBootstrapCache } from '@genfeedai/contexts/providers/protected-bootstrap/client-protected-bootstrap';
import { useBrand } from '@genfeedai/contexts/user/brand-context/brand-context';
import { useRoutedOrganization } from '@genfeedai/contexts/user/organization-context/organization-context';
import {
  ButtonSize,
  ButtonVariant,
  CardPadding,
  CardVariant,
} from '@genfeedai/contracts';
import type { IOrganizationSetting } from '@genfeedai/contracts/interfaces';
import { useAuthedQuery } from '@hooks/auth/use-authed-query/use-authed-query';
import { getJsonApiErrorMessage } from '@services/core/json-api-error-message';
import { logger } from '@services/core/logger.service';
import { NotificationsService } from '@services/core/notifications.service';
import { OrganizationsService } from '@services/organization/organizations.service';
import { useQueryClient } from '@tanstack/react-query';
import Card from '@ui/card/Card';
import {
  Alert,
  AlertActions,
  AlertDescription,
  AlertTitle,
} from '@ui/primitives/alert';
import { BrandAvatar } from '@ui/primitives/brand-avatar';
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
import { AlertCircle } from 'lucide-react';
import { useTranslations } from 'next-intl';
import {
  createContext,
  type ReactElement,
  type ReactNode,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
} from 'react';

interface ModalScopeOrganization {
  id: string;
  label: string;
  slug: string;
  logoUrl?: string | null;
  isOwner?: boolean;
}

interface OrganizationSettingsReadEntry {
  error: string | null;
  organization: ModalScopeOrganization;
  settings: IOrganizationSetting | null;
  status: 'fulfilled' | 'rejected';
}

interface MultiOrgWriteFailure {
  errorMessage: string;
  organization: ModalScopeOrganization;
}

interface MultiOrgWriteOutcome<T = unknown> {
  cancelled: boolean;
  failed: MultiOrgWriteFailure[];
  succeeded: Array<{ organization: ModalScopeOrganization; result: T }>;
}

interface MultiOrgWriteRequest<T = unknown> {
  execute: (organization: ModalScopeOrganization) => Promise<T>;
  organizations?: readonly ModalScopeOrganization[];
  /** Defaults to true: refreshes all-org settings and active org settings after writes. */
  refreshSettingsCache?: boolean;
}

interface ModalOrganizationScopeValue {
  allSettingsEntries: readonly OrganizationSettingsReadEntry[];
  canUseAllOrganizations: boolean;
  clearWriteFailures: () => void;
  confirmMultiOrgWrite: <T = unknown>(
    request: MultiOrgWriteRequest<T>,
  ) => Promise<MultiOrgWriteOutcome<T>>;
  failedReadEntries: readonly OrganizationSettingsReadEntry[];
  fulfilledSettings: readonly IOrganizationSetting[];
  getSettingsForOrganization: (
    organizationId: string,
  ) => IOrganizationSetting | null;
  isAllOrganizations: boolean;
  isLoadingAllSettings: boolean;
  organizations: readonly ModalScopeOrganization[];
  refreshAllSettings: () => Promise<void>;
  setAllOrganizations: (enabled: boolean) => void;
  writeFailures: readonly MultiOrgWriteFailure[];
}

interface PendingMultiOrgWrite {
  execute: (organization: ModalScopeOrganization) => Promise<unknown>;
  organizations: readonly ModalScopeOrganization[];
  refreshSettingsCache: boolean;
  resolve: (outcome: MultiOrgWriteOutcome<unknown>) => void;
}

const ALL_ORG_SETTINGS_QUERY_KEY = 'modal-all-organizations-settings';
const EMPTY_ENTRIES: OrganizationSettingsReadEntry[] = [];

const ModalOrganizationScopeContext =
  createContext<ModalOrganizationScopeValue | null>(null);

export function useOptionalModalOrganizationScope(): ModalOrganizationScopeValue | null {
  return useContext(ModalOrganizationScopeContext);
}

export function useModalOrganizationScope(): ModalOrganizationScopeValue {
  const value = useContext(ModalOrganizationScopeContext);
  if (!value) {
    throw new Error(
      'useModalOrganizationScope must be used within ModalOrganizationScopeProvider',
    );
  }
  return value;
}

/**
 * Shared client-side "All organizations" scope for the Settings and Connectors
 * modals (#12762). Reads fan out one normal `GET /organizations/:id/settings`
 * per organization; writes confirm with "Apply to N organizations" listing
 * every organization name, fan out one request per organization, and report
 * failures per organization afterwards.
 */
export function ModalOrganizationScopeProvider({
  children,
}: {
  children: ReactNode;
}): ReactElement {
  const translate = useTranslations('common.settings.multiOrg');
  const { organizations: routedOrganizations } = useRoutedOrganization();
  const { organizationId: activeOrganizationId, refreshSettings } = useBrand();
  const queryClient = useQueryClient();

  const organizations: readonly ModalScopeOrganization[] = routedOrganizations;
  const canUseAllOrganizations = organizations.length > 1;
  const [isAllSelected, setIsAllSelected] = useState(false);
  const isAllOrganizations = isAllSelected && canUseAllOrganizations;

  const [pendingWrite, setPendingWrite] = useState<PendingMultiOrgWrite | null>(
    null,
  );
  const [isApplying, setIsApplying] = useState(false);
  const [writeFailures, setWriteFailures] = useState<MultiOrgWriteFailure[]>(
    [],
  );
  const pendingWriteRef = useRef<PendingMultiOrgWrite | null>(null);
  pendingWriteRef.current = pendingWrite;

  const orgIdsKey = useMemo(
    () => organizations.map((organization) => organization.id).join(','),
    [organizations],
  );
  const queryKey = useMemo(
    () => [ALL_ORG_SETTINGS_QUERY_KEY, orgIdsKey] as const,
    [orgIdsKey],
  );

  const settingsQuery = useAuthedQuery<
    OrganizationsService,
    OrganizationSettingsReadEntry[]
  >({
    enabled: isAllOrganizations && organizations.length > 1,
    queryFn: async (service) => {
      const results = await Promise.allSettled(
        organizations.map((organization) =>
          service.getSettings(organization.id),
        ),
      );
      return results.map((result, index) => {
        const organization = organizations[index];
        if (result.status === 'fulfilled') {
          return {
            error: null,
            organization,
            settings: result.value,
            status: 'fulfilled' as const,
          };
        }
        return {
          error: getJsonApiErrorMessage(
            result.reason,
            translate('requestFailed'),
          ),
          organization,
          settings: null,
          status: 'rejected' as const,
        };
      });
    },
    queryKey,
    service: (token: string) => OrganizationsService.getInstance(token),
  });

  const allSettingsEntries = settingsQuery.data ?? EMPTY_ENTRIES;
  const fulfilledSettings = useMemo(
    () =>
      allSettingsEntries
        .map((entry) => entry.settings)
        .filter(
          (settings): settings is IOrganizationSetting => settings !== null,
        ),
    [allSettingsEntries],
  );
  const failedReadEntries = useMemo(
    () => allSettingsEntries.filter((entry) => entry.status === 'rejected'),
    [allSettingsEntries],
  );

  const getSettingsForOrganization = useCallback(
    (organizationId: string): IOrganizationSetting | null =>
      allSettingsEntries.find(
        (entry) => entry.organization.id === organizationId,
      )?.settings ?? null,
    [allSettingsEntries],
  );

  const refreshAllSettings = useCallback(async () => {
    await queryClient.invalidateQueries({
      queryKey: [ALL_ORG_SETTINGS_QUERY_KEY],
    });
  }, [queryClient]);

  const setAllOrganizations = useCallback((enabled: boolean) => {
    setIsAllSelected(enabled);
    setWriteFailures([]);
  }, []);

  const clearWriteFailures = useCallback(() => {
    setWriteFailures([]);
  }, []);

  const confirmMultiOrgWrite = useCallback(
    <T = unknown>(
      request: MultiOrgWriteRequest<T>,
    ): Promise<MultiOrgWriteOutcome<T>> => {
      const targetOrganizations = request.organizations ?? organizations;
      if (targetOrganizations.length === 0) {
        return Promise.resolve({
          cancelled: true,
          failed: [],
          succeeded: [],
        });
      }

      return new Promise<MultiOrgWriteOutcome<T>>((resolve) => {
        if (pendingWriteRef.current) {
          pendingWriteRef.current.resolve({
            cancelled: true,
            failed: [],
            succeeded: [],
          });
        }
        setPendingWrite({
          execute: request.execute as (
            organization: ModalScopeOrganization,
          ) => Promise<unknown>,
          organizations: targetOrganizations,
          refreshSettingsCache: request.refreshSettingsCache ?? true,
          resolve: resolve as (outcome: MultiOrgWriteOutcome<unknown>) => void,
        });
      });
    },
    [organizations],
  );

  const handleCancelPending = useCallback(() => {
    if (isApplying) {
      return;
    }
    const current = pendingWriteRef.current;
    setPendingWrite(null);
    current?.resolve({
      cancelled: true,
      failed: [],
      succeeded: [],
    });
  }, [isApplying]);

  const handleConfirmPending = useCallback(async () => {
    const current = pendingWriteRef.current;
    if (!current || isApplying) {
      return;
    }

    setIsApplying(true);
    setWriteFailures([]);

    try {
      const results = await Promise.allSettled(
        current.organizations.map((organization) =>
          current.execute(organization),
        ),
      );
      const succeeded: Array<{
        organization: ModalScopeOrganization;
        result: unknown;
      }> = [];
      const failed: MultiOrgWriteFailure[] = [];

      results.forEach((result, index) => {
        const organization = current.organizations[index];
        if (result.status === 'fulfilled') {
          succeeded.push({ organization, result: result.value });
        } else {
          logger.error(
            `Multi-organization write failed for ${organization.label}`,
            result.reason,
          );
          failed.push({
            errorMessage: getJsonApiErrorMessage(
              result.reason,
              translate('requestFailed'),
            ),
            organization,
          });
        }
      });

      setWriteFailures(failed);
      const notifications = NotificationsService.getInstance();
      if (failed.length === 0) {
        notifications.success(
          translate('appliedAll', { count: succeeded.length }),
        );
      } else if (succeeded.length > 0) {
        notifications.error(
          translate('appliedPartial', {
            succeeded: succeeded.length,
            total: current.organizations.length,
          }),
        );
      } else {
        notifications.error(
          translate('failedAll', { count: current.organizations.length }),
        );
      }

      if (current.refreshSettingsCache && succeeded.length > 0) {
        clearClientProtectedBootstrapCache();
        if (
          activeOrganizationId &&
          succeeded.some(
            (entry) => entry.organization.id === activeOrganizationId,
          )
        ) {
          await refreshSettings();
        }
        await refreshAllSettings();
      }

      setPendingWrite(null);
      current.resolve({
        cancelled: false,
        failed,
        succeeded,
      });
    } finally {
      setIsApplying(false);
    }
  }, [
    activeOrganizationId,
    isApplying,
    refreshAllSettings,
    refreshSettings,
    translate,
  ]);

  const value = useMemo<ModalOrganizationScopeValue>(
    () => ({
      allSettingsEntries,
      canUseAllOrganizations,
      clearWriteFailures,
      confirmMultiOrgWrite,
      failedReadEntries,
      fulfilledSettings,
      getSettingsForOrganization,
      isAllOrganizations,
      isLoadingAllSettings: isAllOrganizations && settingsQuery.isPending,
      organizations,
      refreshAllSettings,
      setAllOrganizations,
      writeFailures,
    }),
    [
      allSettingsEntries,
      canUseAllOrganizations,
      clearWriteFailures,
      confirmMultiOrgWrite,
      failedReadEntries,
      fulfilledSettings,
      getSettingsForOrganization,
      isAllOrganizations,
      organizations,
      refreshAllSettings,
      setAllOrganizations,
      settingsQuery.isPending,
      writeFailures,
    ],
  );

  return (
    <ModalOrganizationScopeContext.Provider value={value}>
      {children}
      {pendingWrite ? (
        <Dialog
          onOpenChange={(isOpen) => {
            if (!isOpen) {
              handleCancelPending();
            }
          }}
          open
        >
          <DialogContent
            className="max-w-md"
            data-testid="multi-org-confirm-dialog"
          >
            <DialogHeader>
              <DialogTitle>
                {translate('confirmTitle', {
                  count: pendingWrite.organizations.length,
                })}
              </DialogTitle>
              <DialogDescription>
                {translate('confirmDescription')}
              </DialogDescription>
            </DialogHeader>
            <DialogBody>
              <ul
                className="flex flex-col gap-2"
                data-testid="multi-org-confirm-list"
              >
                {pendingWrite.organizations.map((organization) => (
                  <Card
                    as="li"
                    bodyClassName="flex-row items-center gap-2 text-sm"
                    key={organization.id}
                    padding={CardPadding.SM}
                    variant={CardVariant.BORDERED}
                  >
                    <BrandAvatar
                      alt={organization.label}
                      name={organization.label}
                      size="xs"
                      src={organization.logoUrl}
                    />
                    <span className="truncate font-medium">
                      {organization.label}
                    </span>
                  </Card>
                ))}
              </ul>
            </DialogBody>
            <DialogFooter>
              <Button
                isDisabled={isApplying}
                label={translate('cancel')}
                onClick={handleCancelPending}
                size={ButtonSize.SM}
                variant={ButtonVariant.GHOST}
              />
              <Button
                data-testid="multi-org-confirm-apply"
                isDisabled={isApplying}
                isLoading={isApplying}
                label={
                  isApplying
                    ? translate('applying')
                    : translate('confirmAction', {
                        count: pendingWrite.organizations.length,
                      })
                }
                onClick={() => {
                  void handleConfirmPending();
                }}
                size={ButtonSize.SM}
              />
            </DialogFooter>
          </DialogContent>
        </Dialog>
      ) : null}
    </ModalOrganizationScopeContext.Provider>
  );
}

/**
 * Surfaces read and write failures per organization inside the Settings and
 * Connectors modals when "All organizations" scope is active (#12762).
 */
export function MultiOrgScopeBanner(): ReactElement | null {
  const translate = useTranslations('common.settings.multiOrg');
  const scope = useOptionalModalOrganizationScope();

  if (!scope?.isAllOrganizations) {
    return null;
  }

  const hasReadFailures = scope.failedReadEntries.length > 0;
  const hasWriteFailures = scope.writeFailures.length > 0;

  if (!hasReadFailures && !hasWriteFailures) {
    return null;
  }

  return (
    <div className="flex flex-col gap-2 px-6 pt-4">
      {hasWriteFailures ? (
        <Alert
          data-testid="multi-org-failure-report"
          icon={<AlertCircle aria-hidden="true" className="size-4" />}
          variant="destructive"
        >
          <AlertTitle>
            {translate('failureReportTitle', {
              count: scope.writeFailures.length,
            })}
          </AlertTitle>
          <AlertDescription>
            <ul className="mt-1 flex flex-col gap-1 text-xs">
              {scope.writeFailures.map((failure) => (
                <li key={failure.organization.id}>
                  <span className="font-medium">
                    {failure.organization.label}
                  </span>
                  : {failure.errorMessage}
                </li>
              ))}
            </ul>
          </AlertDescription>
          <AlertActions>
            <Button
              label={translate('dismissFailures')}
              onClick={scope.clearWriteFailures}
              size={ButtonSize.XS}
              variant={ButtonVariant.SECONDARY}
            />
          </AlertActions>
        </Alert>
      ) : null}
      {hasReadFailures ? (
        <Alert
          data-testid="multi-org-load-error"
          icon={<AlertCircle aria-hidden="true" className="size-4" />}
          variant="warning"
        >
          <AlertDescription>
            {translate('loadFailureSummary', {
              count: scope.failedReadEntries.length,
              names: scope.failedReadEntries
                .map((entry) => entry.organization.label)
                .join(', '),
            })}
          </AlertDescription>
        </Alert>
      ) : null}
    </div>
  );
}
