'use client';

import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import { useAuthedService } from '@hooks/auth/use-authed-service/use-authed-service';
import {
  isCollectionFetchReady,
  useCollectionScope,
} from '@hooks/navigation/use-collection-scope/use-collection-scope';
import { HarnessProfilesService } from '@services/ai/harness-profiles.service';
import { getJsonApiErrorMember } from '@services/core/json-api-error-message';
import { logger } from '@services/core/logger.service';
import { NotificationsService } from '@services/core/notifications.service';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button } from '@ui/primitives/button';
import { InlineMessage } from '@ui/primitives/inline-message';
import { useTranslations } from 'next-intl';

/** A suggestion is written after the refusal returns, so the page looks again. */
const RECHECK_MS = 60_000;

/**
 * The better brand rule Genfeed suggests after several refusals for the same
 * reason. It stays out of the way of the piece being decided, and changes
 * nothing until the person picks the new rule.
 */
export default function ReviewRuleRewrite() {
  const translate = useTranslations('pages.publishing.review.ruleRewrite');
  const getService = useAuthedService((token: string) =>
    HarnessProfilesService.getInstance(token),
  );
  const collectionScope = useCollectionScope();
  const { brandId, organizationId } = collectionScope;
  const queryClient = useQueryClient();
  const queryKey = [
    'review-inbox',
    'rule-rewrite',
    organizationId,
    brandId,
  ] as const;
  const { data: suggestion } = useQuery({
    enabled: isCollectionFetchReady(collectionScope) && Boolean(brandId),
    queryFn: async ({ signal }) => {
      const service = await getService();
      return service.findRuleRewrite(brandId as string, signal);
    },
    queryKey,
    refetchInterval: RECHECK_MS,
  });

  const decision = useMutation({
    mutationFn: async (params: {
      isAccepted: boolean;
      brandId: string;
      proposalId: string;
    }) => {
      const service = await getService();
      const body = {
        brandId: params.brandId,
        proposalId: params.proposalId,
      };
      await (params.isAccepted
        ? service.acceptRuleRewrite(body)
        : service.dismissRuleRewrite(body));
    },
    onError: (error) => {
      logger.error('Deciding on the suggested brand rule failed', error);
      NotificationsService.getInstance().error(
        translate(
          getJsonApiErrorMember(error)?.status === 409 ? 'changed' : 'failed',
        ),
      );
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey }),
  });
  const isSaved =
    decision.isSuccess &&
    decision.variables.isAccepted &&
    decision.variables.brandId === brandId;

  if (!brandId || !suggestion) {
    return isSaved ? (
      <InlineMessage className="mx-auto w-full max-w-2xl" tone="muted">
        {translate('saved')}
      </InlineMessage>
    ) : null;
  }

  const decide = (isAccepted: boolean) =>
    decision.mutate({ brandId, isAccepted, proposalId: suggestion.id });

  return (
    <section
      aria-label={translate('title')}
      className="mx-auto flex w-full max-w-2xl flex-col gap-2 border-b border-border pb-4 text-sm"
    >
      <p className="text-foreground">
        {translate(`reasons.${suggestion.rejectionReason}`, {
          count: suggestion.refusalCount,
        })}
      </p>
      <dl className="space-y-1 break-words">
        {suggestion.replacesRule === null ? null : (
          <div>
            <dt className="inline text-muted-foreground">
              {translate('now')}{' '}
            </dt>
            <dd className="inline text-muted-foreground">
              {suggestion.replacesRule}
            </dd>
          </div>
        )}
        <div>
          <dt className="inline text-muted-foreground">
            {translate(
              suggestion.replacesRule === null ? 'added' : 'better',
            )}{' '}
          </dt>
          <dd className="inline text-foreground">{suggestion.rule}</dd>
        </div>
      </dl>
      <div className="flex flex-wrap items-center gap-2">
        <Button
          isDisabled={decision.isPending}
          label={translate('accept')}
          onClick={() => decide(true)}
          size={ButtonSize.SM}
          variant={ButtonVariant.SECONDARY}
          withWrapper={false}
        />
        <Button
          isDisabled={decision.isPending}
          label={
            suggestion.replacesRule === null
              ? translate('keepAll')
              : translate('keep')
          }
          onClick={() => decide(false)}
          size={ButtonSize.SM}
          variant={ButtonVariant.GHOST}
          withWrapper={false}
        />
      </div>
    </section>
  );
}
