'use client';

import { ButtonSize, ButtonVariant, ComponentSize } from '@genfeedai/contracts';
import { APP_ROUTES } from '@genfeedai/contracts/constants';
import { resolveAuthToken } from '@helpers/auth/auth.helper';
import { useAuthIdentity } from '@hooks/auth/use-auth-identity/use-auth-identity';
import { useAuthUser } from '@hooks/auth/use-auth-user/use-auth-user';
import { EnvironmentService } from '@services/core/environment.service';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Badge } from '@ui/primitives/badge';
import { Button } from '@ui/primitives/button';
import { InlineMessage } from '@ui/primitives/inline-message';
import Spinner from '@ui/primitives/spinner';
import { getErrorStatus } from '@utils/error/json-api-status.util';
import { CircleCheck, CircleX, Mail } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import type {
  ClaimedWorkspace,
  WorkspaceClaimDetails,
  WorkspaceClaimProps,
  WorkspaceClaimStepProps,
} from '@/features/auth/props/workspace-claim.props';
import AgentAuthClaimFrame from './claim-frame';

const SUPPORT_EMAIL = 'support@genfeed.ai';
/** Stays under the API's limit for this page. */
const PAYMENT_POLL_MS = 8_000;

async function postClaim<T>(
  action: 'complete' | 'email' | 'inspect',
  sessionId: string,
  init: Pick<RequestInit, 'headers' | 'signal'> = {},
): Promise<T> {
  const response = await fetch(
    `${EnvironmentService.apiEndpoint}/agent/auth/signup/claim/${action}`,
    {
      body: JSON.stringify({ checkout_session: sessionId }),
      headers: { 'Content-Type': 'application/json', ...init.headers },
      method: 'POST',
      signal: init.signal,
    },
  );
  if (!response.ok) {
    throw Object.assign(new Error(`Claim ${action} failed`), {
      response: { status: response.status },
    });
  }
  return (await response.json()) as T;
}

function ClaimStep({
  children,
  description,
  icon,
  title,
}: WorkspaceClaimStepProps) {
  return (
    <div className="space-y-4 text-center">
      <div className="space-y-2">
        {icon ? <div className="flex justify-center">{icon}</div> : null}
        <h2 className="font-semibold">{title}</h2>
        <p className="text-sm text-muted-foreground">{description}</p>
      </div>
      {children}
    </div>
  );
}

/** The person left Stripe Checkout without paying. */
export function WorkspaceClaimCancelled() {
  const translate = useTranslations('common.agentAuth.workspaceClaim');

  return (
    <AgentAuthClaimFrame variant="workspaceClaim">
      <ClaimStep
        description={translate('cancelled.description')}
        title={translate('cancelled.title')}
      />
    </AgentAuthClaimFrame>
  );
}

/**
 * Where Stripe Checkout returns the person who paid for an agent's workspace.
 * They prove the checkout address is theirs by signing in with it, then take
 * the workspace over.
 */
export default function WorkspaceClaim({ sessionId }: WorkspaceClaimProps) {
  const translate = useTranslations('common.agentAuth.workspaceClaim');
  const { getToken, isLoaded, isSignedIn } = useAuthIdentity();
  const { user } = useAuthUser();

  const details = useQuery({
    gcTime: 0,
    queryFn: ({ signal }) =>
      postClaim<WorkspaceClaimDetails>('inspect', sessionId, { signal }),
    queryKey: ['workspace-claim', sessionId],
    refetchInterval: (query) =>
      query.state.data?.status === 'processing' ? PAYMENT_POLL_MS : false,
    refetchOnWindowFocus: false,
    retry: false,
  });
  // The API refuses with 400 once someone else took the workspace over, so
  // reading it again shows where it stands now.
  const onError = (error: Error) => {
    if (getErrorStatus(error) === 400) {
      void details.refetch();
    }
  };
  const link = useMutation({
    mutationFn: () => postClaim<{ email: string }>('email', sessionId),
    onError,
  });
  const takeover = useMutation({
    mutationFn: async () => {
      const token = await resolveAuthToken(getToken);
      return postClaim<ClaimedWorkspace>('complete', sessionId, {
        headers: { Authorization: `Bearer ${token ?? ''}` },
      });
    },
    onError,
  });

  const renderSendLink = () => (
    <>
      {link.error ? (
        <InlineMessage tone="error">
          {translate(
            getErrorStatus(link.error) === 400 ? 'email.limit' : 'email.error',
          )}
        </InlineMessage>
      ) : null}
      <Button
        className="w-full"
        isLoading={link.isPending}
        onClick={() => link.mutate()}
        withWrapper={false}
      >
        {translate('email.action')}
      </Button>
    </>
  );

  const renderStep = () => {
    if (takeover.data) {
      return (
        <ClaimStep
          description={translate(
            takeover.data.has_login_bonus
              ? 'done.descriptionWithBonus'
              : 'done.description',
          )}
          icon={
            <CircleCheck aria-hidden="true" className="size-8 text-success" />
          }
          title={translate('done.title')}
        >
          <Button asChild className="w-full" withWrapper={false}>
            <Link href={takeover.data.workspace_path}>
              {translate('done.action')}
            </Link>
          </Button>
        </ClaimStep>
      );
    }
    if (!details.data && details.error) {
      const isInvalid = getErrorStatus(details.error) === 400;
      return (
        <ClaimStep
          description={translate(
            isInvalid ? 'invalid.description' : 'loadError.description',
          )}
          icon={
            <CircleX aria-hidden="true" className="size-8 text-destructive" />
          }
          title={translate(isInvalid ? 'invalid.title' : 'loadError.title')}
        >
          {isInvalid ? null : (
            <Button
              className="w-full"
              isLoading={details.isFetching}
              onClick={() => void details.refetch()}
              withWrapper={false}
            >
              {translate('loadError.action')}
            </Button>
          )}
        </ClaimStep>
      );
    }
    if (!details.data || !isLoaded) {
      return (
        <div
          aria-busy="true"
          className="flex min-h-32 items-center justify-center"
        >
          <Spinner size={ComponentSize.SM} />
        </div>
      );
    }

    const { email, scopes, status, workspace_name: name } = details.data;
    if (status === 'processing') {
      return (
        <ClaimStep
          description={translate('processing.description')}
          icon={<Spinner size={ComponentSize.SM} />}
          title={translate('processing.title')}
        />
      );
    }
    if (status === 'claimed') {
      return (
        <ClaimStep
          description={translate('claimed.description')}
          title={translate('claimed.title')}
        >
          <Button asChild className="w-full" withWrapper={false}>
            <Link href={isSignedIn ? APP_ROUTES.ROOT : APP_ROUTES.LOGIN}>
              {translate('claimed.action')}
            </Link>
          </Button>
        </ClaimStep>
      );
    }
    if (takeover.error && getErrorStatus(takeover.error) === 410) {
      return (
        <ClaimStep
          description={translate('gone.description')}
          title={translate('gone.title')}
        />
      );
    }
    if (!email) {
      return (
        <ClaimStep
          description={translate('noEmail.description')}
          title={translate('noEmail.title')}
        />
      );
    }
    if (link.data) {
      return (
        <ClaimStep
          description={translate('sent.description', {
            email: link.data.email,
          })}
          icon={
            <Mail aria-hidden="true" className="size-8 text-muted-foreground" />
          }
          title={translate('sent.title')}
        />
      );
    }
    if (!isSignedIn) {
      return (
        <ClaimStep
          description={translate('email.description', { email })}
          title={translate('email.title')}
        >
          {renderSendLink()}
        </ClaimStep>
      );
    }
    // 401: signed in with another address, or the session ran out. The link
    // sent to the checkout address settles both.
    if (takeover.error && getErrorStatus(takeover.error) === 401) {
      return (
        <ClaimStep
          description={translate('mismatch.description', { email })}
          title={translate('mismatch.title')}
        >
          {renderSendLink()}
        </ClaimStep>
      );
    }

    const signedInEmail = user?.primaryEmailAddress?.emailAddress;
    return (
      <>
        <ClaimStep
          description={translate('confirm.description')}
          title={
            name
              ? translate('confirm.title', { name })
              : translate('confirm.titleUnnamed')
          }
        />
        <div className="space-y-3 border-t border-border pt-5">
          <p className="text-sm font-medium">
            {translate('confirm.permissions')}
          </p>
          <div className="flex flex-wrap gap-2">
            {scopes.map((scope) => (
              <Badge
                isMono
                key={scope}
                shape="pill"
                size="lg"
                variant="outline"
              >
                {scope}
              </Badge>
            ))}
          </div>
        </div>
        {takeover.error ? (
          <InlineMessage tone="error">
            {translate('confirm.error')}
          </InlineMessage>
        ) : null}
        <Button
          className="w-full"
          isLoading={takeover.isPending}
          onClick={() => takeover.mutate()}
          withWrapper={false}
        >
          {translate('confirm.action')}
        </Button>
        {signedInEmail ? (
          <p className="text-center text-xs text-muted-foreground">
            {translate('confirm.signedInAs', { email: signedInEmail })}
          </p>
        ) : null}
      </>
    );
  };

  return (
    <AgentAuthClaimFrame variant="workspaceClaim">
      {renderStep()}
      <p className="border-t border-border pt-4 text-center text-xs text-muted-foreground">
        {translate('support')}{' '}
        <Button
          asChild
          size={ButtonSize.INLINE}
          textTransform="none"
          variant={ButtonVariant.LINK}
          withWrapper={false}
        >
          <Link href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</Link>
        </Button>
      </p>
    </AgentAuthClaimFrame>
  );
}
