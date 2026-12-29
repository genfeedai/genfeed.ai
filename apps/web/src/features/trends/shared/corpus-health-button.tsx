'use client';

import {
  ButtonSize,
  ButtonVariant,
  PlatformStatusState,
} from '@genfeedai/contracts';
import type { TrendRefreshHealth } from '@genfeedai/contracts/interfaces';
import { getCollectionPlatformState } from '@genfeedai/helpers/ui/platform-status/platform-status.helper';
import PlatformStatus from '@ui/display/platform-status/PlatformStatus';
import SubbarOverflowMenu from '@ui/layout/subbar-overflow-menu/SubbarOverflowMenu';
import { Button } from '@ui/primitives/button';
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@ui/primitives/dialog';
import { InlineMessage } from '@ui/primitives/inline-message';
import { MetaLine } from '@ui/typography/meta-line';
import { Text } from '@ui/typography/text';
import { CircleCheck, CircleDashed, TriangleAlert } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import type { CorpusHealthButtonProps } from '@/features/trends/props/corpus-health-button.props';

const TABLE_COLUMNS =
  'grid grid-cols-[minmax(0,1.4fr)_1fr_1fr_1.2fr_1.2fr] gap-4';

function timestamp(value: string | null | undefined, fallback: string): string {
  if (!value) return fallback;
  const date = new Date(value);
  return Number.isFinite(date.getTime())
    ? `${date.toISOString().slice(0, 16).replace('T', ' ')} UTC`
    : fallback;
}

function receiptState(receipt: TrendRefreshHealth): PlatformStatusState {
  return getCollectionPlatformState([receipt]);
}

/**
 * Source health as one button in the page header: it warns when a platform's
 * collection failed and opens a dialog with every platform, its provider, its
 * last attempt, its last success and why it failed. Nothing about health sits
 * in the page content. On a phone the page passes `isInMenu`: a healthy or
 * unrecorded state then sits in a "..." menu, and only a warning keeps the
 * button on the title row.
 */
export default function CorpusHealthButton({
  health,
  isUnavailable = false,
  selectedPlatforms = [],
  scope = 'all',
  isInMenu = false,
}: CorpusHealthButtonProps) {
  const translate = useTranslations('ui.discovery');
  const [isOpen, setIsOpen] = useState(false);
  const receipts =
    health?.refreshHealth?.filter(
      (receipt) =>
        (scope === 'all' || receipt.scope === scope) &&
        (!selectedPlatforms.length ||
          selectedPlatforms.includes(receipt.platform)),
    ) ?? [];
  const platforms = selectedPlatforms.length
    ? [...selectedPlatforms]
    : [
        ...new Set([
          ...receipts.map((receipt) => receipt.platform),
          ...(health?.summary.platforms ?? []),
        ]),
      ];
  const unrecordedPlatforms = platforms.filter(
    (platform) => !receipts.some((receipt) => receipt.platform === platform),
  );
  const previewFailures =
    health?.providerFailures.filter(
      (failure) =>
        failure.reason !== 'refresh_failed' &&
        (!selectedPlatforms.length ||
          selectedPlatforms.includes(failure.platform)),
    ) ?? [];
  const degradedCount = platforms.filter(
    (platform) =>
      getCollectionPlatformState(
        receipts.filter((receipt) => receipt.platform === platform),
      ) === PlatformStatusState.DEGRADED,
  ).length;
  const isWarning = isUnavailable || degradedCount > 0;
  const notRecorded = translate('notRecorded');

  const label = isUnavailable
    ? translate('unavailable')
    : !health
      ? translate('checking')
      : degradedCount > 0
        ? translate('platformsDegraded', { count: degradedCount })
        : receipts.length
          ? translate('healthy')
          : translate('noCollection');

  const icon = isWarning ? (
    <TriangleAlert className="size-4 text-warning" />
  ) : receipts.length ? (
    <CircleCheck className="size-4 text-success" />
  ) : (
    <CircleDashed className="size-4 text-muted-foreground" />
  );
  const isDisabled = !health && !isUnavailable;

  return (
    <>
      {isInMenu && !isWarning ? (
        <SubbarOverflowMenu
          actions={[
            {
              icon,
              id: 'source-health',
              isDisabled,
              label: translate('health'),
              onSelect: () => setIsOpen(true),
            },
          ]}
        />
      ) : (
        <Button
          icon={icon}
          isDisabled={isDisabled}
          label={label}
          onClick={() => setIsOpen(true)}
          size={ButtonSize.SM}
          variant={ButtonVariant.SECONDARY}
        />
      )}
      <Dialog onOpenChange={setIsOpen} open={isOpen}>
        <DialogContent size="2xl">
          <DialogHeader>
            <DialogTitle>{translate('health')}</DialogTitle>
            <DialogDescription>
              {translate('healthScope', {
                scope:
                  scope === 'global'
                    ? translate('publicMarket')
                    : translate('allScopes'),
              })}
            </DialogDescription>
          </DialogHeader>
          <DialogBody className="flex flex-col gap-6">
            {isUnavailable ? (
              <InlineMessage role="alert" tone="warning">
                {translate('healthError')}
              </InlineMessage>
            ) : (
              <div className="min-w-0 overflow-x-auto">
                <div className="min-w-[640px]">
                  <Text
                    as="div"
                    variant="eyebrow"
                    size="xs"
                    className={`${TABLE_COLUMNS} border-b border-border pb-2`}
                  >
                    <span>{translate('platform')}</span>
                    <span>{translate('dataset')}</span>
                    <span>{translate('provider')}</span>
                    <span>{translate('lastAttempt')}</span>
                    <span>{translate('lastSuccess')}</span>
                  </Text>
                  <ul className="divide-y divide-border">
                    {receipts.map((receipt) => (
                      <li
                        className="py-3"
                        key={`${receipt.platform}:${receipt.dataset}:${receipt.scope}`}
                      >
                        <div
                          className={`${TABLE_COLUMNS} items-center text-sm`}
                        >
                          <PlatformStatus
                            platform={receipt.platform}
                            state={receiptState(receipt)}
                          />
                          <MetaLine
                            isInline
                            items={[
                              receipt.dataset,
                              receipt.scope === 'global'
                                ? translate('publicMarketTitle')
                                : translate('connectedAccount'),
                            ]}
                          />
                          <span>
                            {receipt.outcome.startsWith('fallback')
                              ? translate('fallbackProvider')
                              : translate('nativeProvider')}
                          </span>
                          <span className="tabular-nums text-muted-foreground">
                            {timestamp(receipt.lastAttemptAt, notRecorded)}
                          </span>
                          <span className="tabular-nums text-muted-foreground">
                            {timestamp(
                              receipt.lastSuccessfulRefreshAt,
                              notRecorded,
                            )}
                          </span>
                        </div>
                        {receipt.reason &&
                        !receipt.outcome.endsWith('available') ? (
                          <InlineMessage
                            className="mt-1.5"
                            role="none"
                            tone="warning"
                          >
                            {translate(`reasons.${receipt.reason}`)}
                          </InlineMessage>
                        ) : null}
                      </li>
                    ))}
                    {unrecordedPlatforms.map((platform) => (
                      <li className="py-3" key={platform}>
                        <PlatformStatus
                          platform={platform}
                          state={PlatformStatusState.NOT_RECORDED}
                        />
                      </li>
                    ))}
                  </ul>
                  {!receipts.length ? (
                    <p className="py-3 text-sm text-muted-foreground">
                      {translate('noAttempts')}
                    </p>
                  ) : null}
                </div>
              </div>
            )}
            {previewFailures.length ? (
              <section aria-label={translate('previewCoverage')}>
                <h3 className="mb-2 text-sm font-medium">
                  {translate('previewCoverage')}
                </h3>
                <ul className="divide-y divide-border">
                  {previewFailures.map((failure) => (
                    <li
                      className="flex flex-wrap items-center justify-between gap-2 py-3"
                      key={`${failure.platform}:${failure.provider}:${failure.reason}`}
                    >
                      <PlatformStatus
                        platform={failure.platform}
                        state={PlatformStatusState.DEGRADED}
                      />
                      <InlineMessage as="span" role="none" tone="warning">
                        {failure.provider}:{' '}
                        {translate(`previewReasons.${failure.reason}`)}
                      </InlineMessage>
                      <span className="tabular-nums text-xs text-muted-foreground">
                        {timestamp(failure.latestObservedAt, notRecorded)}
                      </span>
                    </li>
                  ))}
                </ul>
              </section>
            ) : null}
          </DialogBody>
        </DialogContent>
      </Dialog>
    </>
  );
}
