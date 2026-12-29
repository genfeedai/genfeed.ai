'use client';

import {
  ButtonSize,
  ButtonVariant,
  CardGap,
  CardPadding,
  CardVariant,
  formatPlatformLabel,
} from '@genfeedai/contracts';
import {
  DEFAULT_CONTENT_PREVIEW_DAYS,
  MAX_CONTENT_PREVIEW_DAYS,
  MAX_CONTENT_PREVIEW_ITEMS,
} from '@genfeedai/contracts/constants';
import type { IContentPreview } from '@genfeedai/contracts/interfaces';
import { useAuthedService } from '@hooks/auth/use-authed-service/use-authed-service';
import { AdminWarmupAccountsService } from '@services/admin/warmup-accounts.service';
import { getJsonApiErrorMessage } from '@services/core/json-api-error-message';
import { logger } from '@services/core/logger.service';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { CopyButton } from '@ui/buttons/CopyButton';
import Card from '@ui/card/Card';
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from '@ui/primitives/accordion';
import { Badge } from '@ui/primitives/badge';
import { Button } from '@ui/primitives/button';
import { Checkbox } from '@ui/primitives/checkbox';
import Field from '@ui/primitives/field';
import { Form } from '@ui/primitives/form';
import { InlineMessage } from '@ui/primitives/inline-message';
import { Input } from '@ui/primitives/input';
import { Label } from '@ui/primitives/label';
import { MetaLine } from '@ui/typography/meta-line';
import { format } from 'date-fns';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import type { ConciergePrivateLinkProps } from '@/features/admin/props/concierge.props';
import { isConciergeClosed } from './concierge-invitation';
import { getPrivateLinkStatusKey } from './concierge-private-link-status';

function formatDate(value: string): string {
  return format(new Date(value), 'MMM d, yyyy');
}

/**
 * The private link for one concierge account: pick drafts, create the link,
 * copy it once, then follow its views and close or extend it.
 */
export default function ConciergePrivateLinks({
  account,
}: ConciergePrivateLinkProps) {
  const translate = useTranslations('pages.warmupAccounts.privateLink');
  const [selected, setSelected] = useState<string[]>([]);
  const [days, setDays] = useState(String(DEFAULT_CONTENT_PREVIEW_DAYS));
  const [createdUrl, setCreatedUrl] = useState<string | null>(null);
  const [pending, setPending] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const getService = useAuthedService((token: string) =>
    AdminWarmupAccountsService.getInstance(token),
  );
  const isClosed = isConciergeClosed(account);
  const isReviewed = Boolean(
    account.diagnostics.preparation?.contextReviewedAt,
  );
  const canClaim = Boolean(account.invitation || account.readiness?.ready);

  // Links and drafts come with the single-account read only, and other actions
  // in the sidebar answer without them: read again when the account changes.
  const {
    data: detail,
    isError: hasLoadError,
    refetch,
  } = useQuery({
    placeholderData: keepPreviousData,
    queryFn: async ({ signal }) =>
      (await getService()).getWarmupAccount(account.id, signal),
    queryKey: ['concierge-private-links', account.id, account.updatedAt],
    // An IP-restricted superadmin surface: a refusal does not change on retry.
    retry: false,
  });

  async function run(
    name: string,
    action: (service: AdminWarmupAccountsService) => Promise<IContentPreview>,
    onDone?: (preview: IContentPreview) => void,
  ) {
    setPending(name);
    setError(null);
    try {
      const preview = await action(await getService());
      onDone?.(preview);
      await refetch();
    } catch (failure) {
      logger.error(`Private link ${name} failed`, failure);
      setError(getJsonApiErrorMessage(failure, translate('error')));
    } finally {
      setPending(null);
    }
  }

  const drafts = detail?.draftPosts ?? [];
  const previews = detail?.previews ?? [];
  // A draft that was published or deleted since it was ticked is not sent.
  const postIds = selected.filter((id) =>
    drafts.some((draft) => draft.id === id),
  );
  const isBusy = pending !== null;

  return (
    <Accordion type="single" collapsible>
      <AccordionItem value="private-link">
        <AccordionTrigger>{translate('title')}</AccordionTrigger>
        <AccordionContent>
          <div aria-busy={isBusy} className="space-y-4">
            {error || hasLoadError ? (
              <InlineMessage tone="error">
                {error ?? translate('loadError')}
              </InlineMessage>
            ) : null}
            {createdUrl ? (
              <Card
                gap={CardGap.SM}
                padding={CardPadding.SM}
                variant={CardVariant.BORDERED}
              >
                <p className="text-sm font-medium">{translate('shownOnce')}</p>
                <p className="break-all font-mono text-xs">{createdUrl}</p>
                <CopyButton
                  showLabel
                  label={translate('copy')}
                  size={ButtonSize.SM}
                  value={createdUrl}
                  variant={ButtonVariant.SECONDARY}
                />
              </Card>
            ) : null}

            {isClosed || !detail ? null : !isReviewed ? (
              <p className="text-sm text-muted-foreground">
                {translate('needsReview')}
              </p>
            ) : drafts.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                {translate('noDrafts')}
              </p>
            ) : (
              <Form
                onSubmit={(event) => {
                  event.preventDefault();
                  void run(
                    'create',
                    (service) =>
                      service.createPrivateLink(account.id, {
                        expiresInDays: Number(days),
                        postIds,
                      }),
                    (preview) => {
                      setCreatedUrl(preview.url ?? null);
                      setSelected([]);
                    },
                  );
                }}
              >
                <p className="text-xs text-muted-foreground">
                  {translate('notice')}
                </p>
                <fieldset className="space-y-2">
                  <legend className="text-sm font-semibold">
                    {translate('pickDrafts', {
                      max: MAX_CONTENT_PREVIEW_ITEMS,
                    })}
                  </legend>
                  {drafts.map((draft) => (
                    <Label
                      key={draft.id}
                      className="flex items-start gap-3 text-sm font-normal leading-normal"
                    >
                      <Checkbox
                        className="mt-1 size-4"
                        aria-label={draft.text}
                        isChecked={postIds.includes(draft.id)}
                        isDisabled={
                          !postIds.includes(draft.id) &&
                          postIds.length >= MAX_CONTENT_PREVIEW_ITEMS
                        }
                        onCheckedChange={(checked) =>
                          setSelected((current) =>
                            checked === true
                              ? [...current, draft.id]
                              : current.filter((id) => id !== draft.id),
                          )
                        }
                      />
                      <span className="min-w-0 break-words">
                        {draft.text}
                        {draft.platform ? (
                          <span className="block text-xs text-muted-foreground">
                            {formatPlatformLabel(draft.platform)}
                          </span>
                        ) : null}
                      </span>
                    </Label>
                  ))}
                </fieldset>
                <Field label={translate('lifetime')}>
                  <Input
                    aria-label={translate('lifetime')}
                    type="number"
                    min={1}
                    max={MAX_CONTENT_PREVIEW_DAYS}
                    required
                    value={days}
                    onChange={(event) => setDays(event.target.value)}
                  />
                </Field>
                {canClaim ? null : (
                  <p className="text-xs text-muted-foreground">
                    {translate('claimNotReady')}
                  </p>
                )}
                <Button
                  type="submit"
                  label={translate('create')}
                  isDisabled={isBusy || postIds.length === 0}
                  isLoading={pending === 'create'}
                />
              </Form>
            )}

            {previews.length > 0 ? (
              <ul aria-label={translate('linksTitle')} className="space-y-3">
                {previews.map((preview) => {
                  const status = getPrivateLinkStatusKey(preview, isClosed);
                  const isOpenable =
                    status === 'statusActive' || status === 'statusExpired';

                  return (
                    <Card
                      as="li"
                      key={preview.id}
                      gap={CardGap.SM}
                      padding={CardPadding.SM}
                      variant={CardVariant.BORDERED}
                    >
                      <div className="flex flex-wrap items-center gap-2 text-sm">
                        <Badge
                          variant={
                            status === 'statusActive' ? 'success' : 'outline'
                          }
                        >
                          {translate(status)}
                        </Badge>
                        <span className="text-muted-foreground">
                          {translate('expiresAt', {
                            date: formatDate(preview.expiresAt),
                          })}
                        </span>
                      </div>
                      <MetaLine
                        as="p"
                        items={[
                          translate('views', { count: preview.viewCount }),
                          translate('claimClicks', {
                            count: preview.ctaClickCount,
                          }),
                          preview.lastViewedAt
                            ? translate('lastViewed', {
                                date: formatDate(preview.lastViewedAt),
                              })
                            : null,
                        ]}
                      />
                      {isOpenable ? (
                        <div className="flex flex-wrap gap-2">
                          <Button
                            type="button"
                            size={ButtonSize.SM}
                            variant={ButtonVariant.SECONDARY}
                            label={translate('extend', {
                              days: DEFAULT_CONTENT_PREVIEW_DAYS,
                            })}
                            isDisabled={isBusy}
                            isLoading={pending === `extend-${preview.id}`}
                            onClick={() =>
                              void run(`extend-${preview.id}`, (service) =>
                                service.extendPrivateLink(
                                  account.id,
                                  preview.id,
                                  {
                                    extendByDays: DEFAULT_CONTENT_PREVIEW_DAYS,
                                  },
                                ),
                              )
                            }
                          />
                          <Button
                            type="button"
                            size={ButtonSize.SM}
                            variant={ButtonVariant.DESTRUCTIVE}
                            label={translate('revoke')}
                            isDisabled={isBusy}
                            isLoading={pending === `revoke-${preview.id}`}
                            onClick={() =>
                              void run(`revoke-${preview.id}`, (service) =>
                                service.revokePrivateLink(
                                  account.id,
                                  preview.id,
                                ),
                              )
                            }
                          />
                        </div>
                      ) : null}
                    </Card>
                  );
                })}
              </ul>
            ) : null}
          </div>
        </AccordionContent>
      </AccordionItem>
    </Accordion>
  );
}
