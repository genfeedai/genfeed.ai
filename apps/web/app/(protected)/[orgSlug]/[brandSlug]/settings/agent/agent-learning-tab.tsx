'use client';

import {
  ButtonVariant,
  ComponentSize,
  ContentLearningMode,
  MemberRole,
} from '@genfeedai/contracts';
import type {
  LearningAccountView,
  LearningControlInput,
} from '@genfeedai/contracts/interfaces/analytics/content-learning.interface';
import { ContentLearningService } from '@genfeedai/services/analytics/content-learning.service';
import { useAuthedService } from '@hooks/auth/use-authed-service/use-authed-service';
import { useCollectionScope } from '@hooks/navigation/use-collection-scope/use-collection-scope';
import { getJsonApiErrorMember } from '@services/core/json-api-error-message';
import ButtonRefresh from '@ui/buttons/refresh/button-refresh/ButtonRefresh';
import Card from '@ui/card/Card';
import PlatformBadge from '@ui/display/platform-badge/PlatformBadge';
import Container from '@ui/layout/container/Container';
import { Button } from '@ui/primitives/button';
import { EmptyState } from '@ui/primitives/empty-state';
import { InlineMessage } from '@ui/primitives/inline-message';
import { useTranslations } from 'next-intl';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useConnectorsModal } from '@/features/connectors/modal/use-connectors-modal';
import type {
  AgentLearningStatusProps,
  AgentLearningTabProps,
} from '@/features/settings/props/learning.props';
import { useUserRole } from '@/hooks/auth/use-user-role/use-user-role';

type SafetyAction = 'pause' | 'shadow' | 'disable';
const ACTIONS: SafetyAction[] = ['pause', 'shadow', 'disable'];

function statusCode(error: unknown): number | undefined {
  if (typeof error !== 'object' || error === null) return undefined;
  if ('isAuthError' in error && error.isAuthError === true) return 401;
  const member = getJsonApiErrorMember(error);
  const response = 'response' in error ? error.response : undefined;
  const status =
    member?.status ??
    ('status' in error ? error.status : undefined) ??
    ('statusCode' in error ? error.statusCode : undefined) ??
    (typeof response === 'object' && response !== null && 'status' in response
      ? response.status
      : undefined);
  return typeof status === 'number' && Number.isInteger(status)
    ? status
    : undefined;
}

export default function AgentLearningTab({ brandId }: AgentLearningTabProps) {
  const scope = useCollectionScope();
  const role = useUserRole();
  const getService = useAuthedService((token: string) =>
    ContentLearningService.getInstance(token),
  );
  const scopeKey = JSON.stringify([
    scope.organizationId,
    scope.brandId,
    scope.isReady,
    brandId,
    role,
  ]);
  const previousService = useRef(getService);
  const previousScope = useRef(scopeKey);
  const generation = useRef(0);
  if (
    previousService.current !== getService ||
    previousScope.current !== scopeKey
  ) {
    generation.current += 1;
    previousService.current = getService;
    previousScope.current = scopeKey;
  }
  const capturedGeneration = generation.current;
  const isCurrent = useCallback(
    () => generation.current === capturedGeneration,
    [capturedGeneration],
  );
  // A new actor/session or scope clears evidence during render and invalidates old continuations before effects run.
  return (
    <LearningStatus
      key={capturedGeneration}
      brandId={brandId}
      getService={getService}
      isCurrent={isCurrent}
    />
  );
}

function LearningStatus({
  brandId,
  getService,
  isCurrent,
}: AgentLearningStatusProps) {
  const translate = useTranslations('pages.brandHarnessSettings.learning');
  const translateSocial = useTranslations('pages.brandSocialMedia');
  const connectors = useConnectorsModal();
  const scope = useCollectionScope();
  const role = useUserRole();
  const canManage = role === MemberRole.OWNER || role === MemberRole.ADMIN;
  const isReady =
    scope.isReady && Boolean(scope.organizationId) && scope.brandId === brandId;
  const organizationId = scope.organizationId;
  const [accounts, setAccounts] = useState<LearningAccountView[] | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [hasReadError, setHasReadError] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [refresh, setRefresh] = useState(0);
  const [intent, setIntent] = useState<LearningControlInput | null>(null);
  const [intentCredential, setIntentCredential] = useState<string | null>(null);
  const [isPending, setIsPending] = useState(false);
  const [hasRetry, setHasRetry] = useState(false);
  const [hasCompleted, setHasCompleted] = useState(false);
  const isMounted = useRef(true);
  const pendingRef = useRef(false);
  const readController = useRef<AbortController | null>(null);
  const readSequence = useRef(0);

  const load = useCallback(
    async function load(
      signal: AbortSignal,
      sequence: number,
    ): Promise<boolean> {
      setIsLoading(true);
      setHasReadError(false);
      try {
        const service = await getService();
        if (signal.aborted || !isMounted.current || !isCurrent()) return false;
        const data = await service.accounts(brandId, signal);
        if (
          signal.aborted ||
          !isMounted.current ||
          !isCurrent() ||
          sequence !== readSequence.current
        )
          return false;
        if (
          data.some(
            (account) =>
              account.organizationId !== organizationId ||
              account.brandId !== brandId,
          )
        ) {
          throw new Error('Learning scope mismatch');
        }
        setAccounts(data);
        return true;
      } catch {
        if (
          !signal.aborted &&
          isMounted.current &&
          isCurrent() &&
          sequence === readSequence.current
        ) {
          setAccounts(null);
          setHasReadError(true);
        }
        return false;
      } finally {
        if (
          !signal.aborted &&
          isMounted.current &&
          isCurrent() &&
          sequence === readSequence.current
        )
          setIsLoading(false);
      }
    },
    [brandId, organizationId, getService, isCurrent],
  );

  // use-effect-audit: ignore abortable request
  useEffect(() => {
    isMounted.current = true;
    if (!isReady || refresh < 0)
      return () => {
        isMounted.current = false;
      };
    const controller = new AbortController();
    readController.current = controller;
    const sequence = ++readSequence.current;
    void load(controller.signal, sequence).then((isLoaded) => {
      if (
        isLoaded &&
        !controller.signal.aborted &&
        isMounted.current &&
        isCurrent()
      )
        setHasCompleted(false);
    });
    return () => {
      isMounted.current = false;
      controller.abort();
      readController.current?.abort();
    };
  }, [isReady, load, refresh, isCurrent]);

  async function execute(credentialId: string, body: LearningControlInput) {
    if (
      !canManage ||
      !isReady ||
      pendingRef.current ||
      !isMounted.current ||
      !isCurrent()
    )
      return;
    pendingRef.current = true;
    setIsPending(true);
    setHasRetry(false);
    setNotice(null);
    try {
      const service = await getService();
      if (!isMounted.current || !isCurrent()) return;
      const operation = await service.control(credentialId, body);
      if (!isMounted.current || !isCurrent()) return;
      if (operation.status !== 'completed') {
        setNotice('operationIncomplete');
        setHasRetry(
          operation.status === 'pending' || operation.status === 'running',
        );
        return;
      }
      setIntent(null);
      setIntentCredential(null);
      setHasCompleted(true);
      setNotice('completed');
      readController.current?.abort();
      const controller = new AbortController();
      readController.current = controller;
      const isLoaded = await load(controller.signal, ++readSequence.current);
      if (!isMounted.current || !isCurrent()) return;
      if (!isLoaded) setNotice('completedRefreshFailed');
      else setHasCompleted(false);
    } catch (error) {
      if (!isMounted.current || !isCurrent()) return;
      const status = statusCode(error);
      if (status === 409) {
        setIntent(null);
        setIntentCredential(null);
        setNotice('conflict');
        setRefresh((value) => value + 1);
      } else if (status === 401 || status === 403) {
        setIntent(null);
        setIntentCredential(null);
        setNotice('unauthorized');
      } else {
        setNotice(
          status === undefined || status >= 500 ? 'ambiguous' : 'actionFailed',
        );
        setHasRetry(status === undefined || status >= 500);
        if (status !== undefined && status < 500) {
          setIntent(null);
          setIntentCredential(null);
        }
      }
    } finally {
      if (isMounted.current && isCurrent()) {
        pendingRef.current = false;
        setIsPending(false);
      }
    }
  }

  function choose(account: LearningAccountView, action: SafetyAction) {
    if (
      pendingRef.current ||
      isLoading ||
      hasRetry ||
      hasCompleted ||
      !canManage
    )
      return;
    const body: LearningControlInput = {
      action,
      expectedRevision: account.revision,
      requestId: crypto.randomUUID(),
      reason: `Learning settings safety action: ${action}`,
    };
    setIntent(body);
    setIntentCredential(account.credentialId);
    void execute(account.credentialId, body);
  }

  const unavailable = translate('unavailable');
  return (
    <Container
      fullWidth
      refresh={
        <ButtonRefresh
          onClick={() => setRefresh((value) => value + 1)}
          isRefreshing={isLoading}
          isDisabled={!isReady || isLoading || isPending || hasRetry}
          label={translate('refresh')}
        />
      }
    >
      <section aria-label={translate('title')} className="grid gap-4">
        <p>{translate('description')}</p>
        {!canManage ? <p>{translate('readOnly')}</p> : null}
        {notice ? (
          <InlineMessage tone="muted">{translate(notice)}</InlineMessage>
        ) : null}
        {hasRetry && intent && intentCredential && canManage ? (
          <Button
            disabled={isPending}
            onClick={() => void execute(intentCredential, intent)}
          >
            {translate('retryAction')}
          </Button>
        ) : null}
        {!isReady ? (
          <p>{translate('scopeUnavailable')}</p>
        ) : isLoading && accounts === null ? (
          <InlineMessage tone="muted">{translate('loading')}</InlineMessage>
        ) : hasReadError ? (
          <div>
            <InlineMessage tone="error">{translate('loadError')}</InlineMessage>
            <Button
              disabled={isPending || hasRetry}
              onClick={() => setRefresh((value) => value + 1)}
            >
              {translate('retryLoad')}
            </Button>
          </div>
        ) : accounts?.length === 0 ? (
          <EmptyState
            title={translate('empty')}
            action={
              canManage
                ? {
                    label: translateSocial('connectAccount'),
                    onClick: () => connectors.open('socials'),
                  }
                : undefined
            }
          />
        ) : (
          accounts?.map((account) => (
            <Card key={account.credentialId} bodyClassName="grid">
              <h3>
                {translate('accountId')}: <span>{account.credentialId}</span>
              </h3>
              <dl className="grid gap-2">
                <dt>{translate('mode')}</dt>
                <dd>{account.mode}</dd>
                <dt>{translate('revision')}</dt>
                <dd>{account.revision}</dd>
                <dt>{translate('epoch')}</dt>
                <dd>{account.epoch}</dd>
                <dt>{translate('failure')}</dt>
                <dd>{account.failureReason ?? unavailable}</dd>
                <dt>{translate('drift')}</dt>
                <dd>{account.driftState ?? unavailable}</dd>
                <dt>{translate('receiving')}</dt>
                <dd>{account.sharedReleasePreference}</dd>
                <dt>{translate('pinnedRelease')}</dt>
                <dd>{account.pinnedReleaseId ?? unavailable}</dd>
                <dt>{translate('consentVersion')}</dt>
                <dd>
                  {account.sharingConsentVersion ?? translate('noConsent')}
                </dd>
              </dl>
              {account.scopes?.length ? (
                account.scopes.map((cell) => (
                  <section
                    key={cell.scopeKey}
                    className="grid gap-2 border-t border-border pt-3"
                  >
                    <h4>{translate('scopedEvidence')}</h4>
                    <dl className="grid gap-2">
                      <dt>{translate('platform')}</dt>
                      <dd>
                        <PlatformBadge
                          platform={cell.descriptor.platform}
                          size={ComponentSize.SM}
                        />
                      </dd>
                      <dt>{translate('format')}</dt>
                      <dd>{cell.descriptor.format}</dd>
                      <dt>{translate('objective')}</dt>
                      <dd>{cell.descriptor.objective}</dd>
                      <dt>{translate('metricMask')}</dt>
                      <dd>
                        {cell.descriptor.metricWeights
                          .map(([metric, weight]) => `${metric}: ${weight}`)
                          .join(', ') || unavailable}
                      </dd>
                      <dt>{translate('exposureSource')}</dt>
                      <dd>{cell.descriptor.exposureSource}</dd>
                      <dt>{translate('descriptorHash')}</dt>
                      <dd>{cell.descriptorHash}</dd>
                      <dt>{translate('configVersion')}</dt>
                      <dd>{cell.descriptor.configVersion}</dd>
                      <dt>{translate('featureVersion')}</dt>
                      <dd>{cell.descriptor.featureSchema}</dd>
                      <dt>{translate('armVersion')}</dt>
                      <dd>{cell.descriptor.armCatalogVersion}</dd>
                      <dt>{translate('window')}</dt>
                      <dd>{cell.descriptor.windowId}</dd>
                      <dt>{translate('revision')}</dt>
                      <dd>{cell.revision}</dd>
                      <dt>{translate('epoch')}</dt>
                      <dd>{cell.epoch}</dd>
                      <dt>{translate('baselineCount')}</dt>
                      <dd>{cell.baselineCount}</dd>
                      <dt>{translate('activePolicy')}</dt>
                      <dd>{cell.activePolicyId ?? unavailable}</dd>
                      <dt>{translate('pinnedPolicy')}</dt>
                      <dd>{cell.pinnedPolicyId ?? unavailable}</dd>
                      <dt>{translate('lastReward')}</dt>
                      <dd>{cell.lastValidRewardAt ?? unavailable}</dd>
                      <dt>{translate('exclusions')}</dt>
                      <dd>
                        {cell.unavailableReasons.length
                          ? cell.unavailableReasons.join(', ')
                          : translate('noneReported')}
                      </dd>
                    </dl>
                  </section>
                ))
              ) : (
                <p>{translate('noEvidence')}</p>
              )}
              <h4>{translate('selectedStrategy')}</h4>
              <p>{translate('selectionExplanation')}</p>
              {account.latestDecision ? (
                <dl className="grid gap-2">
                  <dt>{translate('decisionId')}</dt>
                  <dd>{account.latestDecision.decisionId ?? unavailable}</dd>
                  <dt>{translate('selectedArm')}</dt>
                  <dd>{account.latestDecision.armId ?? unavailable}</dd>
                  <dt>{translate('selectedPolicy')}</dt>
                  <dd>
                    {account.latestDecision.policyVersionId ?? unavailable}
                  </dd>
                  <dt>{translate('configVersion')}</dt>
                  <dd>{account.latestDecision.configVersion}</dd>
                  <dt>{translate('descriptorHash')}</dt>
                  <dd>
                    {account.latestDecision.descriptorHash ?? unavailable}
                  </dd>
                </dl>
              ) : (
                <p>{translate('selectionUnavailable')}</p>
              )}
              {canManage ? (
                <div className="flex flex-wrap gap-2">
                  {ACTIONS.map((action) => (
                    <Button
                      key={action}
                      variant={ButtonVariant.SECONDARY}
                      disabled={
                        isPending ||
                        isLoading ||
                        hasRetry ||
                        hasCompleted ||
                        (action === 'pause' &&
                          account.mode === ContentLearningMode.PAUSED) ||
                        (action === 'shadow' &&
                          account.mode === ContentLearningMode.SHADOW) ||
                        (action === 'disable' &&
                          account.mode === ContentLearningMode.DISABLED)
                      }
                      onClick={() => choose(account, action)}
                    >
                      {translate(`actions.${action}`)}
                    </Button>
                  ))}
                </div>
              ) : null}
            </Card>
          ))
        )}
      </section>
    </Container>
  );
}
