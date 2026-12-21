'use client';

import { ComponentSize, formatChatAppLabel } from '@genfeedai/contracts';
import { APP_ROUTES } from '@genfeedai/contracts/constants';
import { useAuthIdentity } from '@hooks/auth/use-auth-identity/use-auth-identity';
import { useAuthUser } from '@hooks/auth/use-auth-user/use-auth-user';
import { useAuthedService } from '@hooks/auth/use-authed-service/use-authed-service';
import { BotAccountLinksService } from '@services/organization/bot-account-links.service';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Button } from '@ui/primitives/button';
import { InlineMessage } from '@ui/primitives/inline-message';
import Spinner from '@ui/primitives/spinner';
import { getErrorStatus } from '@utils/error/json-api-status.util';
import { CircleCheck, CircleX, MessageCircle, UserRound } from 'lucide-react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import OAuthConsentLayout, {
  OAuthClientCard,
  OAuthConsentColumn,
  OAuthConsentColumns,
  OAuthConsentStep,
} from '@/components/layouts/auth/OAuthConsentLayout';

const CODE_PATTERN = /^[a-f0-9]{48}$/;

/** 412: the Slack workspace was connected before the chat, so the brand has to connect it again. */
function confirmErrorKey(status: number | null | undefined) {
  if (status === 403) return 'confirm.notMember';
  if (status === 412) return 'confirm.reconnectSlack';
  return 'confirm.error';
}

/**
 * Where the private link from a chat app lands. The signed-in person sees
 * which chat account asked and connects it to the workspace they work in.
 *
 * Discord and Slack come back here too, after the person approved Genfeed
 * there: the link code is then in `state` and the chat app's own one-time
 * code in `code`.
 */
export default function ChatAccountLinkPage() {
  const translate = useTranslations('common.oauth.chat');
  const router = useRouter();
  const params = useSearchParams();
  const approvalState = params.get('state') ?? '';
  const isFromApproval = CODE_PATTERN.test(approvalState);
  const code = isFromApproval ? approvalState : (params.get('code') ?? '');
  const approvalCode = isFromApproval ? (params.get('code') ?? '') : '';
  const isCodeValid = CODE_PATTERN.test(code);
  const { isLoaded, isSignedIn, userId } = useAuthIdentity();
  const { user } = useAuthUser();
  const getService = useAuthedService((token: string) =>
    BotAccountLinksService.getInstance(token),
  );

  const approvalClaim = useQuery({
    enabled:
      isLoaded && Boolean(isSignedIn) && isCodeValid && Boolean(approvalCode),
    gcTime: 0,
    queryFn: async () => {
      await (await getService()).claimApprovedAccount(code, approvalCode);
      // The chat app's code is spent: a reload now reads the link like any other.
      router.replace(`${APP_ROUTES.OAUTH_CHAT}?code=${code}`);
      return true;
    },
    queryKey: ['bot-account-link-approval', userId, code, approvalCode],
    // The chat app's code works once.
    refetchOnReconnect: false,
    refetchOnWindowFocus: false,
    retry: false,
  });
  const isApprovalClaimed = approvalClaim.isSuccess;

  const challenge = useQuery({
    enabled:
      isLoaded &&
      Boolean(isSignedIn) &&
      isCodeValid &&
      (!isFromApproval || isApprovalClaimed),
    gcTime: 0,
    queryFn: async ({ signal }) =>
      (await getService()).readChallenge(code, signal),
    queryKey: ['bot-account-link-challenge', userId, code],
    // The code is spent by confirming, so a later re-read would only say so.
    refetchOnReconnect: false,
    refetchOnWindowFocus: false,
    retry: false,
  });
  const confirm = useMutation({
    mutationFn: async () => (await getService()).confirm(code),
  });

  const account = challenge.data?.sender?.label;
  const platform = formatChatAppLabel(challenge.data?.platform) ?? '';
  const email = user?.primaryEmailAddress?.emailAddress;
  const confirmStatus = confirm.error ? getErrorStatus(confirm.error) : null;
  const claimStatus = approvalClaim.error
    ? getErrorStatus(approvalClaim.error)
    : null;
  const isLinkSpent =
    !isCodeValid ||
    // The person did not approve Genfeed in the chat app.
    (isFromApproval && !approvalCode) ||
    claimStatus === 404 ||
    confirmStatus === 404 ||
    (challenge.error && getErrorStatus(challenge.error) === 404) ||
    (challenge.data && !account);

  const renderDecision = () => {
    if (!isLoaded) {
      return (
        <OAuthConsentStep
          description={translate('loading.description')}
          icon={<Spinner size={ComponentSize.SM} />}
          title={translate('loading.title')}
        />
      );
    }
    if (isLinkSpent) {
      return (
        <OAuthConsentStep
          description={translate(
            isFromApproval
              ? 'expired.approvalDescription'
              : 'expired.description',
          )}
          icon={<CircleX className="size-4 text-destructive" />}
          title={translate('expired.title')}
        />
      );
    }
    if (!isSignedIn) {
      const query = isFromApproval
        ? `code=${encodeURIComponent(approvalCode)}&state=${code}`
        : `code=${code}`;
      const callbackUrl = encodeURIComponent(
        `${APP_ROUTES.OAUTH_CHAT}?${query}`,
      );
      return (
        <>
          <OAuthConsentStep
            description={translate('signIn.description')}
            title={translate('signIn.title')}
          />
          <Button asChild className="w-full" withWrapper={false}>
            <Link href={`${APP_ROUTES.LOGIN}?callbackUrl=${callbackUrl}`}>
              {translate('signIn.action')}
            </Link>
          </Button>
        </>
      );
    }
    if (approvalClaim.error) {
      return (
        <>
          <OAuthConsentStep
            description={translate('loadError.description')}
            icon={<CircleX className="size-4 text-destructive" />}
            title={translate('loadError.title')}
          />
          <Button
            className="w-full"
            isLoading={approvalClaim.isFetching}
            onClick={() => void approvalClaim.refetch()}
            withWrapper={false}
          >
            {translate('tryAgain')}
          </Button>
        </>
      );
    }
    if (challenge.error) {
      return (
        <>
          <OAuthConsentStep
            description={translate('loadError.description')}
            icon={<CircleX className="size-4 text-destructive" />}
            title={translate('loadError.title')}
          />
          <Button
            className="w-full"
            isLoading={challenge.isFetching}
            onClick={() => void challenge.refetch()}
            withWrapper={false}
          >
            {translate('tryAgain')}
          </Button>
        </>
      );
    }
    if (!challenge.data || !account) {
      return (
        <OAuthConsentStep
          description={translate('loading.description')}
          icon={<Spinner size={ComponentSize.SM} />}
          title={translate('loading.title')}
        />
      );
    }
    if (confirm.isSuccess) {
      return (
        <OAuthConsentStep
          description={translate('connected.description', { platform })}
          icon={<CircleCheck className="size-4 text-success" />}
          title={translate('connected.title')}
        />
      );
    }
    if (confirmStatus === 409) {
      return (
        <OAuthConsentStep
          description={translate('taken.description', { account })}
          icon={<CircleX className="size-4 text-destructive" />}
          title={translate('taken.title')}
        />
      );
    }
    return (
      <>
        <OAuthConsentStep
          description={translate('confirm.description', {
            organization: challenge.data.organizationLabel,
            platform,
          })}
          title={translate('confirm.title')}
        />
        {confirm.error ? (
          <InlineMessage tone="error">
            {translate(confirmErrorKey(confirmStatus))}
          </InlineMessage>
        ) : null}
        <Button
          className="w-full"
          isLoading={confirm.isPending}
          onClick={() => confirm.mutate()}
          withWrapper={false}
        >
          {translate('confirm.action')}
        </Button>
      </>
    );
  };

  return (
    <OAuthConsentLayout
      description={translate('subtitle')}
      isWide
      title={translate('title')}
    >
      <OAuthConsentColumns>
        <OAuthConsentColumn>
          <OAuthClientCard
            detail={platform || translate('client.unknownApp')}
            icon={<MessageCircle className="size-4 text-muted-foreground" />}
            label={translate('client.label')}
            name={account ?? translate('client.unknownAccount')}
          />
          {email ? (
            <p className="flex items-center gap-2 text-sm text-muted-foreground">
              <UserRound aria-hidden="true" className="size-4 shrink-0" />
              {translate('signedInAs', { email })}
            </p>
          ) : null}
        </OAuthConsentColumn>
        <OAuthConsentColumn>{renderDecision()}</OAuthConsentColumn>
      </OAuthConsentColumns>
    </OAuthConsentLayout>
  );
}
