'use client';

import { APP_ROUTES } from '@genfeedai/contracts/constants';
import { resolveAuthToken } from '@helpers/auth/auth.helper';
import { useAuthIdentity } from '@hooks/auth/use-auth-identity/use-auth-identity';
import { EnvironmentService } from '@services/core/environment.service';
import { getJsonApiErrorMessage } from '@services/core/json-api-error-message';
import { Badge } from '@ui/primitives/badge';
import { Button } from '@ui/primitives/button';
import { InlineMessage } from '@ui/primitives/inline-message';
import { Input } from '@ui/primitives/input';
import { Label } from '@ui/primitives/label';
import { CircleCheck } from 'lucide-react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import type {
  ClaimDetails,
  ClaimResponse,
  ClaimState,
} from '@/features/auth/props/agent-auth-claim-content.props';
import AgentAuthClaimFallback from './claim-fallback';
import AgentAuthClaimFrame from './claim-frame';

const SIX_DIGIT_CODE_PATTERN = /^\d{6}$/;
const NON_DIGITS_PATTERN = /\D/g;

export default function AgentAuthClaimContent() {
  const translate = useTranslations('common.agentAuth.claim');
  const searchParams = useSearchParams();
  const { getToken, isLoaded, isSignedIn } = useAuthIdentity();
  const controllerRef = useRef<AbortController | null>(null);
  const [userCode, setUserCode] = useState('');
  const [claimDetails, setClaimDetails] = useState<ClaimDetails | null>(null);
  const [claimDetailsError, setClaimDetailsError] = useState<string | null>(
    null,
  );
  const [claimState, setClaimState] = useState<ClaimState>({
    error: null,
    isComplete: false,
    isSubmitting: false,
  });
  const claimAttemptToken = searchParams.get('claim_attempt_token');
  const callbackPath = claimAttemptToken
    ? `${APP_ROUTES.AGENT_AUTH_CLAIM}?claim_attempt_token=${encodeURIComponent(claimAttemptToken)}`
    : APP_ROUTES.AGENT_AUTH_CLAIM;
  const loginHref = `${APP_ROUTES.LOGIN}?callbackUrl=${encodeURIComponent(callbackPath)}`;
  const hasValidRequest = Boolean(
    claimAttemptToken && claimAttemptToken.length >= 32,
  );

  // use-effect-audit: ignore releases timers, requests or subscriptions on unmount
  useEffect(
    () => () => {
      controllerRef.current?.abort();
    },
    [],
  );

  // use-effect-audit: ignore abortable request
  useEffect(() => {
    if (!isSignedIn || !hasValidRequest || !claimAttemptToken) {
      return;
    }

    const controller = new AbortController();
    setClaimDetails(null);
    setClaimDetailsError(null);

    async function loadClaimDetails(): Promise<void> {
      try {
        const response = await fetch(
          `${EnvironmentService.apiEndpoint}/agent/auth/claim/inspect`,
          {
            body: JSON.stringify({
              claim_attempt_token: claimAttemptToken,
            }),
            headers: { 'Content-Type': 'application/json' },
            method: 'POST',
            signal: controller.signal,
          },
        );
        const data = (await response.json()) as ClaimDetails & ClaimResponse;
        if (!response.ok || !Array.isArray(data.requested_scopes)) {
          throw new Error(
            data.error_description ||
              data.detail ||
              data.message ||
              data.error ||
              translate('errors.unavailable'),
          );
        }
        if (!controller.signal.aborted) {
          setClaimDetails(data);
        }
      } catch (error: unknown) {
        if (!controller.signal.aborted) {
          setClaimDetailsError(
            getJsonApiErrorMessage(error, translate('errors.unavailable')),
          );
        }
      }
    }

    void loadClaimDetails();
    return () => controller.abort();
  }, [claimAttemptToken, hasValidRequest, isSignedIn, translate]);

  async function completeClaim(): Promise<void> {
    if (!claimAttemptToken || !SIX_DIGIT_CODE_PATTERN.test(userCode)) {
      setClaimState({
        error: translate('errors.codeRequired'),
        isComplete: false,
        isSubmitting: false,
      });
      return;
    }

    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;
    setClaimState({
      error: null,
      isComplete: false,
      isSubmitting: true,
    });

    try {
      const token = await resolveAuthToken(getToken);
      if (!token) {
        throw new Error(translate('errors.sessionExpired'));
      }

      const response = await fetch(
        `${EnvironmentService.apiEndpoint}/agent/auth/claim/complete`,
        {
          body: JSON.stringify({
            claim_attempt_token: claimAttemptToken,
            user_code: userCode,
          }),
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
          },
          method: 'POST',
          signal: controller.signal,
        },
      );
      const data = (await response.json()) as ClaimResponse;
      if (!response.ok || data.status !== 'claimed') {
        throw new Error(
          data.error_description ||
            data.detail ||
            data.message ||
            data.error ||
            translate('errors.completionFailed'),
        );
      }

      setClaimState({ error: null, isComplete: true, isSubmitting: false });
    } catch (error: unknown) {
      if (controller.signal.aborted) {
        return;
      }
      setClaimState({
        error: getJsonApiErrorMessage(
          error,
          translate('errors.completionFailed'),
        ),
        isComplete: false,
        isSubmitting: false,
      });
    }
  }

  if (!isLoaded) {
    return <AgentAuthClaimFallback />;
  }

  return (
    <AgentAuthClaimFrame>
      {!hasValidRequest ? (
        <div className="space-y-2 text-center">
          <h2 className="font-semibold">{translate('invalid.title')}</h2>
          <p className="text-sm text-muted-foreground">
            {translate('invalid.description')}
          </p>
        </div>
      ) : !isSignedIn ? (
        <div className="space-y-4 text-center">
          <div className="space-y-2">
            <h2 className="font-semibold">{translate('signIn.title')}</h2>
            <p className="text-sm text-muted-foreground">
              {translate('signIn.description')}
            </p>
          </div>
          <Button asChild className="w-full" withWrapper={false}>
            <Link href={loginHref}>{translate('signIn.action')}</Link>
          </Button>
        </div>
      ) : claimState.isComplete || claimDetails?.status === 'claimed' ? (
        <div className="space-y-3 text-center">
          <CircleCheck
            className="mx-auto size-8 text-success"
            aria-hidden="true"
          />
          <h2 className="font-semibold">{translate('success.title')}</h2>
          <p className="text-sm text-muted-foreground">
            {translate('success.description')}
          </p>
        </div>
      ) : claimDetailsError ? (
        <div className="space-y-2 text-center">
          <h2 className="font-semibold">{translate('unavailableTitle')}</h2>
          <InlineMessage tone="error">{claimDetailsError}</InlineMessage>
        </div>
      ) : !claimDetails ? (
        <p className="text-center text-sm text-muted-foreground">
          {translate('loading')}
        </p>
      ) : (
        <>
          <div className="space-y-3 border-b border-border pb-5">
            <p className="text-sm font-medium">
              {translate('permissionsTitle')}
            </p>
            <div className="flex flex-wrap gap-2">
              {claimDetails.requested_scopes.map((scope) => (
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

          <div className="space-y-2">
            <Label htmlFor="agent-auth-user-code">
              {translate('code.label')}
            </Label>
            <Input
              autoComplete="one-time-code"
              id="agent-auth-user-code"
              inputMode="numeric"
              maxLength={6}
              placeholder={translate('code.placeholder')}
              value={userCode}
              onChange={(event) =>
                setUserCode(
                  event.target.value
                    .replace(NON_DIGITS_PATTERN, '')
                    .slice(0, 6),
                )
              }
            />
            <p className="text-xs text-muted-foreground">
              {translate('code.help')}
            </p>
          </div>

          {claimState.error ? (
            <InlineMessage tone="error">{claimState.error}</InlineMessage>
          ) : null}

          <Button
            className="w-full"
            disabled={claimState.isSubmitting || userCode.length !== 6}
            onClick={() => void completeClaim()}
          >
            {claimState.isSubmitting
              ? translate('actions.authorizing')
              : translate('actions.authorize')}
          </Button>
        </>
      )}
    </AgentAuthClaimFrame>
  );
}
