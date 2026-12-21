'use client';

import { useBrand } from '@contexts/user/brand-context/brand-context';
import { ButtonVariant } from '@genfeedai/contracts';
import { useAuthedService } from '@hooks/auth/use-authed-service/use-authed-service';
import { getJsonApiErrorMessage } from '@services/core/json-api-error-message';
import { logger } from '@services/core/logger.service';
import { NotificationsService } from '@services/core/notifications.service';
import { BrandsService } from '@services/social/brands.service';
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
import { SelectField } from '@ui/primitives/select';
import { useTranslations } from 'next-intl';
import {
  type ChangeEvent,
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react';
import type {
  BrandMoveDialogProps,
  BrandMoveEntry,
  BrandMoveEntryStatus,
} from '@/features/settings/props/brand-move.props';
import {
  countByStatus,
  describePreview,
  markOnlyBrandBlocked,
  summarizeBatch,
} from './brand-move.util';
import { useBrandMoveDestinations } from './use-brand-move-destinations';

type BrandMovePhase = 'choose' | 'checking' | 'review' | 'moving' | 'done';

const STATUS_BADGE_VARIANTS: Record<
  BrandMoveEntryStatus,
  'destructive' | 'secondary' | 'success' | 'warning'
> = {
  blocked: 'warning',
  checking: 'secondary',
  failed: 'destructive',
  moved: 'success',
  moving: 'secondary',
  ready: 'success',
};

function errorReason(error: unknown, fallback: string): string {
  return getJsonApiErrorMessage(error, fallback);
}

export default function BrandMoveDialog({
  brands,
  onClose,
  onMoved,
  sourceBrandCount,
  sourceOrganizationId,
}: BrandMoveDialogProps) {
  const { refreshBrands } = useBrand();
  const notificationsService = NotificationsService.getInstance();
  const translate = useTranslations('common.settings.brandMove');

  const getBrandsService = useAuthedService((token: string) =>
    BrandsService.getInstance(token),
  );

  const [destinationId, setDestinationId] = useState('');
  const [phase, setPhase] = useState<BrandMovePhase>('choose');
  const [entries, setEntries] = useState<BrandMoveEntry[]>(() =>
    brands.map((brand) => ({ brand, status: 'checking' })),
  );
  // Bumped on every destination change so a slow preview run can't overwrite
  // the results of a newer one.
  const runIdRef = useRef(0);
  const moveControllerRef = useRef<AbortController | null>(null);
  // use-effect-audit: ignore releases timers, requests or subscriptions on unmount
  useEffect(
    () => () => {
      moveControllerRef.current?.abort();
      runIdRef.current += 1;
    },
    [],
  );

  const { destinations: availableDestinations } =
    useBrandMoveDestinations(sourceOrganizationId);

  const updateEntry = useCallback(
    (brandId: string, patch: Partial<BrandMoveEntry>) => {
      setEntries((current) =>
        current.map((entry) =>
          entry.brand.id === brandId ? { ...entry, ...patch } : entry,
        ),
      );
    },
    [],
  );

  const checkDestination = useCallback(
    async (nextDestinationId: string) => {
      const runId = ++runIdRef.current;
      setDestinationId(nextDestinationId);

      if (!nextDestinationId) {
        setPhase('choose');
        return;
      }

      setPhase('checking');
      setEntries(brands.map((brand) => ({ brand, status: 'checking' })));

      let service: BrandsService;
      try {
        service = await getBrandsService();
      } catch (error) {
        logger.error('Failed to prepare brand move preview', error);
        if (runId === runIdRef.current) {
          setEntries(
            brands.map((brand) => ({
              brand,
              reason: translate('setupFailed'),
              status: 'blocked',
            })),
          );
          setPhase('review');
        }
        return;
      }
      const checked: BrandMoveEntry[] = [];

      for (const brand of brands) {
        let entry: BrandMoveEntry;
        try {
          const preview = await service.getRelocationPreview(
            brand.id,
            nextDestinationId,
          );
          entry = { brand, preview, status: 'ready' };
        } catch (error) {
          logger.error('Failed to preview brand move', error);
          entry = {
            brand,
            reason: errorReason(error, translate('checkFailed')),
            status: 'blocked',
          };
        }

        if (runId !== runIdRef.current) {
          return;
        }
        checked.push(entry);
        updateEntry(brand.id, entry);
      }

      setEntries(
        markOnlyBrandBlocked(checked, sourceBrandCount, translate('onlyBrand')),
      );
      setPhase('review');
    },
    [brands, getBrandsService, sourceBrandCount, translate, updateEntry],
  );

  const handleDestinationChange = useCallback(
    (event: ChangeEvent<HTMLSelectElement>) => {
      void checkDestination(event.target.value);
    },
    [checkDestination],
  );

  const handleMove = useCallback(async () => {
    setPhase('moving');
    const controller = new AbortController();
    moveControllerRef.current = controller;
    let service: BrandsService;
    try {
      service = await getBrandsService();
    } catch (error) {
      // Nothing was moved, so go back to review and let the user retry.
      logger.error('Failed to prepare brand move', error);
      notificationsService.error(translate('setupFailed'));
      setPhase('review');
      return;
    }
    const results = await Promise.all(
      entries.map(async (entry): Promise<BrandMoveEntry> => {
        if (entry.status !== 'ready') return entry;
        updateEntry(entry.brand.id, { status: 'moving' });
        let result: BrandMoveEntry;
        try {
          const { summary } = await service.relocateBrand(
            entry.brand.id,
            { organizationId: destinationId },
            {
              signal: controller.signal,
              onProcessing: (isReconnecting) =>
                updateEntry(entry.brand.id, {
                  reason: translate(
                    isReconnecting ? 'reconnecting' : 'processing',
                  ),
                }),
            },
          );
          result = {
            ...entry,
            membersSevered: summary.membersSevered,
            reason: undefined,
            status: 'moved',
          };
        } catch (error) {
          if (controller.signal.aborted) return entry;
          logger.error('Failed to move brand', error);
          result = {
            ...entry,
            reason: errorReason(error, translate('moveFailed')),
            status: 'failed',
          };
        }
        if (!controller.signal.aborted) updateEntry(entry.brand.id, result);
        return result;
      }),
    );
    if (controller.signal.aborted) return;

    const movedCount = countByStatus(results, 'moved');
    if (movedCount > 0) {
      // The moves are done; a failed refresh must not leave the dialog busy.
      try {
        await onMoved();
        await refreshBrands();
      } catch (error) {
        logger.error('Failed to refresh brands after move', error);
      }
    }

    setPhase('done');
    const message = summarizeBatch(results, translate);
    if (countByStatus(results, 'failed') > 0) {
      notificationsService.error(message);
    } else {
      notificationsService.success(message);
    }
  }, [
    destinationId,
    entries,
    getBrandsService,
    notificationsService,
    onMoved,
    refreshBrands,
    translate,
    updateEntry,
  ]);

  const readyCount = countByStatus(entries, 'ready');
  const isBusy = phase === 'checking' || phase === 'moving';

  return (
    <Dialog
      open
      onOpenChange={(isOpen) => {
        if (!isOpen) {
          onClose();
        }
      }}
    >
      <DialogContent
        aria-describedby={undefined}
        className="max-w-xl"
        showCloseButton={false}
      >
        <DialogHeader>
          <DialogTitle>
            {brands.length === 1
              ? translate('titleOne')
              : translate('titleMany', { count: brands.length })}
          </DialogTitle>
          <DialogDescription>{translate('description')}</DialogDescription>
        </DialogHeader>

        <DialogBody className="flex flex-col gap-4">
          <SelectField
            label={translate('destinationLabel')}
            name="destinationOrganizationId"
            placeholder={translate('destinationPlaceholder')}
            value={destinationId}
            onChange={handleDestinationChange}
            isDisabled={isBusy || phase === 'done'}
          >
            {availableDestinations.map((destination) => (
              <option key={destination.id} value={destination.id}>
                {destination.label}
              </option>
            ))}
          </SelectField>

          {phase !== 'choose' ? (
            <ul
              aria-live="polite"
              className="flex flex-col gap-3"
              data-testid="brand-move-list"
            >
              {entries.map((entry) => {
                const detail =
                  entry.status === 'ready' && entry.preview
                    ? describePreview(entry.preview, translate)
                    : entry.status === 'moved' && entry.membersSevered
                      ? translate('membersLost', {
                          count: entry.membersSevered,
                        })
                      : entry.reason;
                return (
                  <li
                    className="flex flex-col gap-1"
                    data-testid={`brand-move-${entry.brand.id}`}
                    key={entry.brand.id}
                  >
                    <div className="flex items-center justify-between gap-3">
                      <span className="font-medium">{entry.brand.label}</span>
                      <Badge variant={STATUS_BADGE_VARIANTS[entry.status]}>
                        {translate(`status.${entry.status}`)}
                      </Badge>
                    </div>
                    {detail ? (
                      <p className="text-sm text-muted-foreground">{detail}</p>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          ) : null}
        </DialogBody>

        <DialogFooter>
          <Button
            label={translate(
              phase === 'done' || phase === 'moving' ? 'close' : 'cancel',
            )}
            onClick={onClose}
            variant={ButtonVariant.GHOST}
          />
          {phase !== 'done' ? (
            <Button
              isDisabled={phase !== 'review' || readyCount === 0}
              isLoading={phase === 'moving'}
              label={
                readyCount === 0
                  ? translate('moveNone')
                  : readyCount === 1
                    ? translate('moveOne')
                    : translate('moveMany', { count: readyCount })
              }
              onClick={() => void handleMove()}
              variant={ButtonVariant.DESTRUCTIVE}
            />
          ) : null}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
