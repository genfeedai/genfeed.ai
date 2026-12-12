'use client';

import {
  ButtonVariant,
  CardPadding,
  CreditHoldRecoveryAction,
} from '@genfeedai/contracts';
import { formatCreditBalanceExact } from '@genfeedai/contracts/constants';
import type { AdminCreditHoldRow } from '@genfeedai/contracts/interfaces';
import { useAuthedQuery } from '@hooks/auth/use-authed-query/use-authed-query';
import { useAuthedService } from '@hooks/auth/use-authed-service/use-authed-service';
import { AdminCreditHoldsService } from '@services/admin/credit-holds.service';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import Card from '@ui/card/Card';
import { SkeletonCard } from '@ui/display/skeleton/skeleton';
import { Button } from '@ui/primitives/button';
import { InlineMessage } from '@ui/primitives/inline-message';
import { Input } from '@ui/primitives/input';
import { useTranslations } from 'next-intl';
import { useCallback, useState } from 'react';
import type { CreditHoldsPanelProps } from '@/features/admin/props/credit-holds-panel.props';

export default function CreditHoldsPanel({
  organizationId,
  organizationName,
}: CreditHoldsPanelProps) {
  const t = useTranslations('pages.adminCreditHolds');
  const queryClient = useQueryClient();
  const getService = useAuthedService((token: string) =>
    AdminCreditHoldsService.getInstance(token),
  );
  const [cursor, setCursor] = useState<string>();
  const [reason, setReason] = useState('');
  const [selected, setSelected] = useState<AdminCreditHoldRow>();
  const [action, setAction] = useState(CreditHoldRecoveryAction.RELEASE);
  // Cached per organization and cursor, scoped to the signed-in account.
  const report = useAuthedQuery({
    queryFn: (service, signal) => service.list(organizationId, cursor, signal),
    queryKey: ['admin', 'credit-holds', organizationId, { cursor }],
    service: (token: string) => AdminCreditHoldsService.getInstance(token),
  });
  const mutation = useMutation({
    mutationFn: async () => {
      if (!selected) throw new Error('Select a credit hold');
      return (await getService()).act(organizationId, selected.id, {
        action,
        reason,
      });
    },
    onSuccess: async () => {
      setSelected(undefined);
      setReason('');
      await Promise.all([
        report.refetch(),
        // The subscriptions list shows the balance the action just changed.
        queryClient.invalidateQueries({ queryKey: ['admin', 'subscriptions'] }),
      ]);
    },
  });
  // The panel sits below the table: bring it into view when it opens, whether
  // from a row action or from the link in the stuck-hold email. A stable ref
  // callback runs once, on mount.
  const scrollIntoViewOnOpen = useCallback((section: HTMLElement | null) => {
    section?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
  }, []);
  const actionLabel = t(
    action === CreditHoldRecoveryAction.CHARGE
      ? 'actionCharge'
      : 'actionRelease',
  );
  return (
    <section
      ref={scrollIntoViewOnOpen}
      className="mt-6 space-y-3"
      aria-label={t('sectionLabel', { organization: organizationName })}
    >
      <h2 className="font-semibold">
        {t('title', { organization: organizationName })}
      </h2>
      <p className="text-muted-foreground text-sm">{t('description')}</p>
      {report.isLoading && (
        <SkeletonCard
          label={t('loading')}
          showActions={false}
          showDescription={false}
          showImage={false}
        />
      )}
      {report.error && (
        <InlineMessage tone="error">{t('loadError')}</InlineMessage>
      )}
      {report.data?.rows.length === 0 && <p>{t('empty')}</p>}
      {report.data?.rows.map((hold) => (
        <Card
          key={hold.id}
          bodyClassName="flex-row flex-wrap items-center"
          padding={CardPadding.SM}
        >
          <span>
            {t('holdSummary', {
              amount: formatCreditBalanceExact(hold.amount),
              id: hold.id,
              provider: hold.provider ?? t('unknownProvider'),
              status: hold.status,
            })}
          </span>
          {hold.blockedReason && (
            <span className="text-muted-foreground text-sm">
              {hold.blockedReason}
            </span>
          )}
          <Button
            variant={ButtonVariant.SECONDARY}
            disabled={!hold.canRelease || mutation.isPending}
            onClick={() => {
              mutation.reset();
              setSelected(hold);
              setAction(CreditHoldRecoveryAction.RELEASE);
            }}
          >
            {t('releaseHold')}
          </Button>
          <Button
            variant={ButtonVariant.SECONDARY}
            disabled={!hold.canCharge || mutation.isPending}
            onClick={() => {
              mutation.reset();
              setSelected(hold);
              setAction(CreditHoldRecoveryAction.CHARGE);
            }}
          >
            {t('chargeQuotedAmount')}
          </Button>
        </Card>
      ))}
      {selected && (
        <Card padding={CardPadding.SM}>
          <p>
            {t('confirmPrompt', {
              action: actionLabel,
              amount: formatCreditBalanceExact(selected.amount),
              id: selected.id,
            })}
          </p>
          <Input
            aria-label={t('reasonLabel')}
            placeholder={t('reasonPlaceholder')}
            value={reason}
            maxLength={500}
            onChange={(event) => setReason(event.target.value)}
          />
          <div className="flex flex-wrap gap-2">
            <Button
              disabled={reason.trim().length < 8 || mutation.isPending}
              onClick={() => mutation.mutate()}
            >
              {t('confirmAction', { action: actionLabel })}
            </Button>
            <Button
              variant={ButtonVariant.GHOST}
              disabled={mutation.isPending}
              onClick={() => setSelected(undefined)}
            >
              {t('cancel')}
            </Button>
          </div>
          {mutation.error && (
            <InlineMessage tone="error">{t('recoveryFailed')}</InlineMessage>
          )}
        </Card>
      )}
      <Button
        variant={ButtonVariant.SECONDARY}
        disabled={report.isFetching || mutation.isPending}
        onClick={() => report.refetch()}
      >
        {t('refresh')}
      </Button>
      {report.data?.nextCursor && (
        <Button
          variant={ButtonVariant.SECONDARY}
          disabled={mutation.isPending}
          onClick={() => setCursor(report.data?.nextCursor ?? undefined)}
        >
          {t('next')}
        </Button>
      )}
      {cursor && (
        <Button
          variant={ButtonVariant.GHOST}
          disabled={mutation.isPending}
          onClick={() => setCursor(undefined)}
        >
          {t('first')}
        </Button>
      )}
    </section>
  );
}
