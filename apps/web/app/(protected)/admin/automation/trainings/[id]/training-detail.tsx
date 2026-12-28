'use client';

import { TrainingProvider } from '@contexts/content/training-context/training-context';
import { useBrand } from '@contexts/user/brand-context/brand-context';
import { useRegisterBreadcrumbLeaf } from '@genfeedai/contexts/ui/breadcrumb-leaf-context';
import { CardPadding } from '@genfeedai/contracts';
import { APP_ROUTES } from '@genfeedai/contracts/constants';
import type { IBrand } from '@genfeedai/contracts/interfaces';
import type { TrainingLayoutContentProps } from '@genfeedai/contracts/interfaces/training/training-layout-content.interface';
import { Code } from '@genfeedai/ui';
import { useAuthedQuery } from '@hooks/auth/use-authed-query/use-authed-query';
import { useAuthedService } from '@hooks/auth/use-authed-service/use-authed-service';
import type { Training } from '@models/ai/training.model';
import { TrainingsService } from '@services/ai/trainings.service';
import { logger } from '@services/core/logger.service';
import { NotificationsService } from '@services/core/notifications.service';
import Card from '@ui/card/Card';
import CardIcon from '@ui/card/icon/CardIcon';
import { SkeletonCard } from '@ui/display/skeleton/skeleton';
import AdminPageShell from '@ui/layout/admin-page-shell/AdminPageShell';
import Container from '@ui/layout/container/Container';
import Loading from '@ui/loading/default/Loading';
import { Badge } from '@ui/primitives/badge';
import { Button } from '@ui/primitives/button';
import { EditableText } from '@ui/primitives/editable-text';
import { getApiErrorMessage } from '@utils/error/error-handler.util';
import { Database, Image } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useCallback } from 'react';
import { useNotifyOnLoadError } from '@/hooks/utils/use-notify-on-load-error/use-notify-on-load-error';

export default function TrainingDetail({
  children,
  trainingId,
}: TrainingLayoutContentProps) {
  const translate = useTranslations('pages.adminTrainings');
  const { brands } = useBrand();

  const notificationsService = NotificationsService.getInstance();

  // Cached per training: coming back to it paints the details at once while
  // they refresh.
  const trainingQuery = useAuthedQuery({
    enabled: Boolean(trainingId),
    queryFn: async (service, signal) => {
      try {
        return (await service.findOne(trainingId, {}, signal)) ?? null;
      } catch (error) {
        if (!signal.aborted) {
          logger.error(`GET /trainings/${trainingId} failed`, error);
        }
        throw error;
      }
    },
    queryKey: ['admin', 'trainings', trainingId],
    service: (token: string) => TrainingsService.getInstance(token),
  });
  const {
    errorUpdatedAt,
    isError,
    isPending: isLoading,
    refetch,
  } = trainingQuery;
  const training = trainingQuery.data ?? null;
  useRegisterBreadcrumbLeaf(trainingId, training?.label);
  const error = isError
    ? getApiErrorMessage(trainingQuery.error, translate('loadError'))
    : null;
  const loadTraining = useCallback(async () => {
    await refetch();
  }, [refetch]);

  useNotifyOnLoadError({
    errorUpdatedAt,
    hasError: isError,
    notify: () => notificationsService.error(translate('loadError')),
  });

  // Saves one edited field and reloads the record without the page-level
  // loading state, so the title does not flash while it saves.
  const getTrainingsService = useAuthedService(
    useCallback((token: string) => TrainingsService.getInstance(token), []),
  );
  const saveTrainingField = useCallback(
    async (patch: Partial<Training>) => {
      const url = `PATCH /trainings/${trainingId}`;

      try {
        const service = await getTrainingsService();
        await service.patch(trainingId, patch);
        await refetch();
      } catch (error) {
        logger.error(`${url} failed`, error);
        notificationsService.error(translate('saveError'));
        throw error;
      }
    },
    [getTrainingsService, notificationsService, refetch, trainingId, translate],
  );

  const isTrainingUnavailable = !isLoading && !training;

  // Static regardless of load state — the destinations and their badges
  // already degrade gracefully when `training` is null (badge omitted, not
  // a crash) — so the error branch below can render the exact same tab bar
  // instead of dropping it. Sharing this object is what keeps the two
  // branches' `headerTabs` from drifting apart and reintroducing the flip
  // this admin route had: an error after a successful load used to replace
  // the whole page (module chrome + tabs) with the bare classic error card.
  const trainingSubNavHeaderTabs = {
    fullWidth: false,
    tabs: [
      {
        badge:
          training?.totalGeneratedImages !== undefined ? (
            <Badge value={training.totalGeneratedImages} variant="info" />
          ) : undefined,
        href: `${APP_ROUTES.ADMIN.AUTOMATION.TRAININGS}/${trainingId}`,
        icon: Image,
        label: translate('images'),
      },
      {
        badge:
          training?.totalSources !== undefined ? (
            <Badge value={training.totalSources} variant="secondary" />
          ) : undefined,
        href: `${APP_ROUTES.ADMIN.AUTOMATION.TRAININGS}/${trainingId}/sources`,
        icon: Database,
        label: translate('sources'),
      },
    ],
  };

  if (error || isTrainingUnavailable) {
    return (
      <>
        <Container>
          <Card padding={CardPadding.XL} isCentered>
            <CardIcon
              className="mx-auto mb-4"
              tone="destructive"
              size="xl"
              shape="full"
              icon={<span className="text-2xl text-destructive">!</span>}
            />

            <h3 className="text-lg font-semibold text-foreground mb-2">
              {translate('loadError')}
            </h3>

            <p className="text-muted-foreground mb-4">
              {error || translate('notFound')}
            </p>

            <Button
              label={translate('retry')}
              onClick={() => {
                void loadTraining();
              }}
              className="mt-4"
            />
          </Card>
        </Container>

        <AdminPageShell
          title={translate('title')}
          tabs={trainingSubNavHeaderTabs}
          onRefresh={() => void loadTraining()}
        >
          {null}
        </AdminPageShell>
      </>
    );
  }

  const trainingAccount = training?.brand as IBrand | undefined;

  return (
    <>
      <Container>
        <Card>
          {training ? (
            <div className="flex items-start justify-between">
              <div className="flex-1">
                <div className="flex items-start justify-between mb-2">
                  <EditableText
                    ariaLabel={translate('editLabel')}
                    displayClassName="text-2xl font-semibold text-foreground"
                    isRequired
                    onSave={(label) => saveTrainingField({ label })}
                    value={training.label}
                  />
                </div>

                <EditableText
                  ariaLabel={translate('editDescription')}
                  className="mb-4"
                  displayClassName="text-muted-foreground"
                  isMultiline
                  onSave={(description) => saveTrainingField({ description })}
                  placeholder={translate('addDescription')}
                  value={training.description}
                />

                <div className="flex flex-wrap gap-4 mt-4">
                  <div className="flex items-center gap-2">
                    <span className="text-sm text-muted-foreground">
                      {translate('status')}
                    </span>
                    <Badge status={training.status}>{training.status}</Badge>
                  </div>

                  <div className="flex items-center gap-2">
                    <span className="text-sm text-muted-foreground">
                      {translate('brand')}
                    </span>
                    <Code size="md">
                      {trainingAccount
                        ? brands.find(
                            (a: IBrand) => a.id === trainingAccount?.id,
                          )?.label ||
                          (trainingAccount as IBrand)?.label ||
                          translate('unknownBrand')
                        : '-'}
                    </Code>
                  </div>

                  {training.trigger && (
                    <div className="flex items-center gap-2">
                      <span className="text-sm text-muted-foreground">
                        {translate('trigger')}
                      </span>
                      <Code size="md">{training.trigger}</Code>
                    </div>
                  )}

                  {training.category && (
                    <div className="flex items-center gap-2">
                      <span className="text-sm text-muted-foreground">
                        {translate('category')}
                      </span>
                      <Code size="md">{training.category}</Code>
                    </div>
                  )}

                  {training.steps && (
                    <div className="flex items-center gap-2">
                      <span className="text-sm text-muted-foreground">
                        {translate('steps')}
                      </span>
                      <Code size="md">{training.steps}</Code>
                    </div>
                  )}
                </div>
              </div>
            </div>
          ) : (
            <SkeletonCard showImage={false} />
          )}
        </Card>
      </Container>

      <AdminPageShell
        title={translate('title')}
        tabs={trainingSubNavHeaderTabs}
        onRefresh={() => void loadTraining()}
      >
        {training ? (
          <TrainingProvider training={training} refreshTraining={loadTraining}>
            {children}
          </TrainingProvider>
        ) : (
          <Loading isFullSize={false} />
        )}
      </AdminPageShell>
    </>
  );
}
