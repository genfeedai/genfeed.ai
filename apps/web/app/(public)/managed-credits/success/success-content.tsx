'use client';

import {
  ButtonSize,
  ButtonVariant,
  CardPadding,
  ComponentSize,
} from '@genfeedai/contracts';
import { Code } from '@genfeedai/ui';
import {
  isManagedCreditsTransientError,
  ManagedCreditsService,
} from '@services/billing/managed-credits.service';
import { ClipboardService } from '@services/core/clipboard.service';
import Card from '@ui/card/Card';
import CardIcon from '@ui/card/icon/CardIcon';
import { Button } from '@ui/primitives/button';
import { InlineMessage } from '@ui/primitives/inline-message';
import Spinner from '@ui/primitives/spinner';
import { Text } from '@ui/typography/text';
import {
  CircleCheck,
  Clipboard,
  ClipboardCheck,
  Key,
  TriangleAlert,
} from 'lucide-react';
import { useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import { Suspense, useCallback, useEffect, useRef, useState } from 'react';
import AuthFormLayout from '@/components/layouts/auth/AuthFormLayout';
import type {
  CopyTarget,
  SuccessState,
} from '@/features/managed-credits/props/managed-credits-success-content.props';
import { ANALYTICS_EVENTS, captureAnalyticsEvent } from '@/lib/analytics';

const CHECKOUT_RESULT_POLL_DELAYS_MS = [1000, 2000, 3000, 5000, 8000];

function buildEnvSnippet(apiKey: string): string {
  return [
    `GENFEED_API_KEY=${apiKey}`,
    `GENFEED_MANAGED_INFERENCE_URL=${ManagedCreditsService.apiEndpoint}/managed-inference`,
  ].join('\n');
}

function readProvisioningError(error: unknown): string {
  return error instanceof Error
    ? error.message
    : 'Managed credits checkout result is not ready yet.';
}

function waitForPollDelay(delayMs: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) {
      resolve();
      return;
    }

    const timeoutId = window.setTimeout(resolve, delayMs);

    signal.addEventListener(
      'abort',
      () => {
        window.clearTimeout(timeoutId);
        resolve();
      },
      { once: true },
    );
  });
}

function ManagedCreditsSuccessContentInner() {
  const translate = useTranslations('common.managedCreditsSuccess');

  const searchParams = useSearchParams();
  const sessionId = searchParams.get('session_id');
  const shouldTrackOnboardingCheckout =
    searchParams.get('checkout') === 'completed' &&
    searchParams.get('checkoutKind') === 'managed_credits';
  const hasTrackedCheckoutCompletionRef = useRef(false);
  const [state, setState] = useState<SuccessState>({
    copyError: null,
    error: null,
    isLoading: true,
    result: null,
  });
  const [copiedTarget, setCopiedTarget] = useState<CopyTarget | null>(null);

  // use-effect-audit: ignore abortable request
  useEffect(() => {
    if (!sessionId) {
      setState({
        copyError: null,
        error: 'Missing Stripe checkout session.',
        isLoading: false,
        result: null,
      });
      return;
    }

    const abortController = new AbortController();
    const { signal } = abortController;
    const checkoutSessionId = sessionId;

    setState({ copyError: null, error: null, isLoading: true, result: null });

    async function loadCheckoutResult() {
      let lastError: unknown = null;

      for (
        let attempt = 0;
        attempt <= CHECKOUT_RESULT_POLL_DELAYS_MS.length;
        attempt += 1
      ) {
        try {
          const result = await ManagedCreditsService.getCheckoutResult(
            checkoutSessionId,
            signal,
          );

          if (!signal.aborted) {
            setState({
              copyError: null,
              error: null,
              isLoading: false,
              result,
            });

            if (
              shouldTrackOnboardingCheckout &&
              !hasTrackedCheckoutCompletionRef.current
            ) {
              hasTrackedCheckoutCompletionRef.current = true;
              captureAnalyticsEvent(ANALYTICS_EVENTS.CHECKOUT_COMPLETED, {
                checkoutKind: 'managed_credits',
                handoffSource: 'stripe_return',
              });
              captureAnalyticsEvent(ANALYTICS_EVENTS.FIRST_CREDIT_PURCHASED, {
                checkoutKind: 'managed_credits',
                handoffSource: 'stripe_return',
              });
            }
          }

          return;
        } catch (error) {
          if (signal.aborted) {
            return;
          }

          lastError = error;

          if (!isManagedCreditsTransientError(error)) {
            break;
          }

          const nextDelay = CHECKOUT_RESULT_POLL_DELAYS_MS[attempt];
          if (nextDelay === undefined) {
            break;
          }

          await waitForPollDelay(nextDelay, signal);
        }
      }

      if (!signal.aborted) {
        setState({
          copyError: null,
          error: readProvisioningError(lastError),
          isLoading: false,
          result: null,
        });
      }
    }

    void loadCheckoutResult();

    return () => {
      abortController.abort();
    };
  }, [sessionId, shouldTrackOnboardingCheckout]);

  const copyValue = useCallback(async (target: CopyTarget, value: string) => {
    if (
      await ClipboardService.getInstance().copyToClipboard(value, {
        isSilent: true,
      })
    ) {
      setCopiedTarget(target);
      setState((previous) => ({ ...previous, copyError: null }));
      window.setTimeout(() => setCopiedTarget(null), 2000);
    } else {
      setCopiedTarget(null);
      setState((previous) => ({
        ...previous,
        copyError:
          'Clipboard access failed. Select and copy the value manually.',
      }));
    }
  }, []);

  const apiKey = state.result?.apiKey ?? '';
  const envSnippet = apiKey ? buildEnvSnippet(apiKey) : '';
  const hasRecoverableExistingKey =
    state.result?.apiKeyAlreadyExists && !state.result.apiKey;

  return (
    <AuthFormLayout>
      <div className="mx-auto w-full max-w-xl">
        <div className="mb-8 text-center">
          <CardIcon
            className="mb-5 inline-flex"
            tone="neutral"
            size="xl"
            isBordered
            icon={<Key className="size-5 text-muted-foreground" />}
          />
          <h1 className="mb-1.5 text-xl font-semibold tracking-tight text-balance">
            {translate('managedCreditsReady')}
          </h1>
          <p className="text-sm text-muted-foreground">
            {translate('addTheManagedKeyTo')}
          </p>
        </div>

        <Card padding={CardPadding.XL}>
          {state.isLoading ? (
            <StepDisplay
              icon={<Spinner size={ComponentSize.LG} />}
              title={translate('provisioningCheckout')}
              description={translate('waitingForStripeToFinish')}
            />
          ) : null}

          {!state.isLoading && state.error ? (
            <StepDisplay
              icon={<TriangleAlert className="size-8 text-warning" />}
              title={translate('provisioningResultNotReady')}
              description={state.error}
            />
          ) : null}

          {!state.isLoading && hasRecoverableExistingKey ? (
            <StepDisplay
              icon={<CircleCheck className="size-8 text-success" />}
              title={translate('creditsAdded')}
              description={translate('thisAccountAlreadyHasA')}
            />
          ) : null}

          {!state.isLoading && apiKey ? (
            <div className="space-y-6">
              <StepDisplay
                icon={<CircleCheck className="size-8 text-success" />}
                title={translate('creditsAdded')}
                description={translate('provisionedFor', {
                  email: state.result?.email ?? translate('yourAccount'),
                })}
              />

              <KeyBlock
                copied={copiedTarget === 'api-key'}
                label="GENFEED_API_KEY"
                value={apiKey}
                onCopy={() => copyValue('api-key', apiKey)}
              />

              <KeyBlock
                copied={copiedTarget === 'env'}
                label={translate('localEnvValues')}
                value={envSnippet}
                onCopy={() => copyValue('env', envSnippet)}
              />

              {state.copyError ? (
                <InlineMessage tone="warning">{state.copyError}</InlineMessage>
              ) : null}
            </div>
          ) : null}
        </Card>
      </div>
    </AuthFormLayout>
  );
}

function KeyBlock({
  copied,
  label,
  onCopy,
  value,
}: {
  copied: boolean;
  label: string;
  onCopy: () => void;
  value: string;
}) {
  return (
    <div className="border-t border-border pt-5">
      <div className="mb-2 flex items-center justify-between gap-3">
        <Text as="p" variant="eyebrow" size="xs">
          {label}
        </Text>
        <Button
          variant={ButtonVariant.SECONDARY}
          size={ButtonSize.SM}
          onClick={onCopy}
        >
          {copied ? (
            <ClipboardCheck className="size-4 text-success" />
          ) : (
            <Clipboard className="size-4" />
          )}
          {copied ? 'Copied' : 'Copy'}
        </Button>
      </div>
      <Code
        display="block"
        size="sm"
        className="max-h-40 whitespace-pre-wrap break-all border border-border text-muted-foreground"
      >
        {value}
      </Code>
    </div>
  );
}

function StepDisplay({
  description,
  icon,
  title,
}: {
  description: string;
  icon: ReactNode;
  title: string;
}) {
  return (
    <div className="flex flex-col items-center gap-3 text-center">
      <div className="mb-1">{icon}</div>
      <h2 className="text-lg font-medium">{title}</h2>
      <p className="max-w-sm text-sm leading-relaxed text-muted-foreground">
        {description}
      </p>
    </div>
  );
}

export default function ManagedCreditsSuccessContent() {
  return (
    <Suspense fallback={null}>
      <ManagedCreditsSuccessContentInner />
    </Suspense>
  );
}
