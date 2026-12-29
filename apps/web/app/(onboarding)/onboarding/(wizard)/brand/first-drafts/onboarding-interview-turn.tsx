'use client';

import { AgentChatMessage } from '@genfeedai/agent/components/AgentChatMessage';
import { AGENT_CONVERSATION_INLINE_ROW_CLASS } from '@genfeedai/agent/constants/conversation-layout.constant';
import type { AgentInputRequest } from '@genfeedai/agent/models/agent-chat.model';
import { ButtonSize } from '@genfeedai/contracts';
import {
  ONBOARDING_BRAND_INTERVIEW_FIELDS,
  ONBOARDING_BRAND_INTERVIEW_INPUT_LIMIT,
  ONBOARDING_BRAND_INTERVIEW_OPTIONS,
  type OnboardingBrandInterviewField,
} from '@genfeedai/contracts/constants';
import { Alert, AlertDescription } from '@ui/primitives/alert';
import { Button } from '@ui/primitives/button';
import Spinner from '@ui/primitives/spinner';
import { useTranslations } from 'next-intl';
import { Fragment, useCallback, useMemo, useRef, useState } from 'react';
import type { FirstDraftsInterviewProps } from '@/features/onboarding/props/first-drafts.props';
import { useBrandInterview } from '@/hooks/utils/use-brand-interview/use-brand-interview';
import OnboardingComposer from './onboarding-composer';

/**
 * In-thread Brand Interview for members without a website.
 * Auto-starts the interview session, renders Q&A turns with real
 * `AgentChatMessage` bubbles, and docks the active question's choices right
 * above `PromptBarComposer` via `AgentInputRequestOverlay`.
 */
export default function OnboardingInterviewTurn({
  brandId,
  initialAnswers,
  onAnswered,
  onComplete,
}: FirstDraftsInterviewProps) {
  const t = useTranslations('pages.onboarding.firstDrafts');
  const interview = useBrandInterview(brandId, true);
  const [draft, setDraft] = useState('');
  const startedBrandRef = useRef<string | null>(null);

  const hasCompleteInitialAnswers = ONBOARDING_BRAND_INTERVIEW_FIELDS.every(
    (key) => Boolean(initialAnswers[key]),
  );
  const answers = hasCompleteInitialAnswers
    ? initialAnswers
    : interview.answeredFields;
  const activeField: OnboardingBrandInterviewField | undefined =
    !hasCompleteInitialAnswers && interview.status === 'in_progress'
      ? ONBOARDING_BRAND_INTERVIEW_FIELDS.find((key) => !answers[key])
      : undefined;
  const isComplete =
    !activeField &&
    (hasCompleteInitialAnswers || interview.status === 'complete');

  // Auto-start the interview on commit so the user enters the conversation with
  // zero extra clicks while never restarting an active or completed session.
  const syncAutoStart = useCallback(
    (node: HTMLDivElement | null) => {
      if (
        !node ||
        hasCompleteInitialAnswers ||
        interview.status !== 'idle' ||
        interview.isLoading ||
        interview.error ||
        startedBrandRef.current === brandId
      ) {
        return;
      }
      startedBrandRef.current = brandId;
      void interview.startInterview();
    },
    [
      brandId,
      hasCompleteInitialAnswers,
      interview.error,
      interview.isLoading,
      interview.startInterview,
      interview.status,
    ],
  );

  const formatAnswer = (
    field: OnboardingBrandInterviewField,
    value: string | string[],
  ) => {
    const options: readonly string[] =
      ONBOARDING_BRAND_INTERVIEW_OPTIONS[field];
    const labelOf = (item: string) => {
      const index = options.indexOf(item);
      return index < 0 ? item : t(`interview.fields.${field}.options.${index}`);
    };
    return Array.isArray(value)
      ? value.map(labelOf).join(', ')
      : labelOf(value);
  };

  const submitAnswer = async (value: string): Promise<boolean> => {
    if (!activeField || value.length > ONBOARDING_BRAND_INTERVIEW_INPUT_LIMIT) {
      return false;
    }
    const result = await interview.submitAnswer(value, activeField, true);
    if (!result) {
      return false;
    }
    onAnswered(activeField);
    if (result.isComplete) {
      onComplete(result.answeredFields ?? {});
    }
    return true;
  };

  const inputRequest = useMemo<AgentInputRequest | null>(() => {
    if (!activeField) return null;
    const fieldIndex = ONBOARDING_BRAND_INTERVIEW_FIELDS.indexOf(activeField);
    const options = ONBOARDING_BRAND_INTERVIEW_OPTIONS[activeField];
    return {
      allowFreeText: true,
      inputRequestId: `onboarding-interview-${activeField}`,
      options: options.map((_, index) => ({
        id: `${activeField}:${index}`,
        label: t(`interview.fields.${activeField}.options.${index}`),
      })),
      prompt: `${t(`interview.fields.${activeField}.question`)} (${fieldIndex + 1}/${ONBOARDING_BRAND_INTERVIEW_FIELDS.length})`,
      threadId: 'onboarding',
      title: t('interview.title'),
    };
  }, [activeField, t]);

  return (
    <div className="flex min-h-0 flex-1 flex-col" ref={syncAutoStart}>
      <div className="flex flex-col gap-2">
        {ONBOARDING_BRAND_INTERVIEW_FIELDS.map((field) => {
          const answer = answers[field];
          if (!answer && activeField !== field) return null;
          return (
            <Fragment key={field}>
              <AgentChatMessage
                isReadOnly
                message={{
                  content: t(`interview.fields.${field}.question`),
                  createdAt: '',
                  id: `interview-q-${field}`,
                  role: 'assistant',
                  threadId: 'onboarding',
                }}
                showFooter={false}
              />
              {answer ? (
                <AgentChatMessage
                  isReadOnly
                  message={{
                    content: formatAnswer(field, answer),
                    createdAt: '',
                    id: `interview-a-${field}`,
                    role: 'user',
                    threadId: 'onboarding',
                  }}
                  showFooter={false}
                />
              ) : null}
            </Fragment>
          );
        })}

        {interview.isLoading ? (
          <div className={AGENT_CONVERSATION_INLINE_ROW_CLASS}>
            <Spinner ariaLabel={t('interview.saving')} />
            <span className="text-xs text-muted-foreground">
              {t('interview.saving')}
            </span>
          </div>
        ) : null}

        {interview.error ? (
          <Alert variant="destructive">
            <AlertDescription>{t('interview.error')}</AlertDescription>
          </Alert>
        ) : null}

        {!hasCompleteInitialAnswers &&
        interview.status === 'idle' &&
        !interview.isLoading ? (
          <div>
            <Button
              label={t('interview.start')}
              onClick={() => void interview.startInterview()}
              size={ButtonSize.SM}
            />
          </div>
        ) : null}

        {isComplete ? (
          <div>
            <Button
              label={t('interview.review')}
              onClick={() => onComplete(answers)}
              size={ButtonSize.SM}
            />
          </div>
        ) : null}
      </div>

      <div className="mt-auto pt-4">
        <OnboardingComposer
          ariaLabel={t('conversation.threadLabel')}
          inputRequest={inputRequest}
          isBusy={interview.isLoading}
          isSubmitDisabled={!activeField}
          maxLength={ONBOARDING_BRAND_INTERVIEW_INPUT_LIMIT}
          onChange={setDraft}
          onOptionSubmit={async (answer, optionIds) => {
            if (!activeField) return;
            const selectedId = optionIds?.[0];
            if (selectedId) {
              const [, idxText] = selectedId.split(':');
              const canonical =
                ONBOARDING_BRAND_INTERVIEW_OPTIONS[activeField][
                  Number(idxText)
                ] ?? answer;
              await submitAnswer(canonical);
              return;
            }
            await submitAnswer(answer);
          }}
          onSubmit={(value) => {
            void submitAnswer(value).then((saved) => {
              if (saved) setDraft('');
            });
          }}
          placeholder={t('conversation.composerPlaceholderInterview')}
          submitLabel={t('conversation.composerSend')}
          value={draft}
        />
      </div>
    </div>
  );
}
