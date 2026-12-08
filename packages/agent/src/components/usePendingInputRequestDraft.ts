import type { PendingInputComposerAction } from '@genfeedai/agent/components/agent-input-request-overlay.types';
import type { AgentInputRequest } from '@genfeedai/agent/models/agent-chat.model';
import {
  buildPendingInputSubmission,
  derivePendingInputProgress,
  normalizeInputRequestQuestions,
  type PendingInputDraftAnswer,
} from '@genfeedai/agent/utils/pending-input-request.util';
import { useResetOnChange } from '@hooks/utils/use-reset-on-change/use-reset-on-change';
import { useTranslations } from 'next-intl';
import { useCallback, useMemo, useRef, useState } from 'react';

interface UsePendingInputRequestDraftParams {
  isSubmitting: boolean;
  onSubmitInputRequest: (
    answer: string,
    optionIds?: string[],
  ) => void | Promise<void>;
  pendingInputRequest: AgentInputRequest | null;
}

export interface PendingInputDraftController {
  answers: Readonly<Record<string, PendingInputDraftAnswer>>;
  composerAction: PendingInputComposerAction | null;
  composerDraftSync: { content: string; nonce: number } | undefined;
  isMultiQuestion: boolean;
  onAdvance: () => void;
  onComposerTextChange: (text: string) => void;
  onToggleOption: (questionId: string, optionId: string) => boolean;
  questionIndex: number;
  submissionError: string | null;
  useComposerSubmit: boolean;
}

export function usePendingInputRequestDraft({
  isSubmitting,
  onSubmitInputRequest,
  pendingInputRequest,
}: UsePendingInputRequestDraftParams): PendingInputDraftController {
  const translate = useTranslations('agent.inputRequest');
  const [answers, setAnswers] = useState<
    Record<string, PendingInputDraftAnswer>
  >({});
  const [questionIndex, setQuestionIndex] = useState(0);
  const [submissionError, setSubmissionError] = useState<string | null>(null);
  const [composerDraftSync, setComposerDraftSync] = useState<
    { content: string; nonce: number } | undefined
  >(undefined);
  const syncNonceRef = useRef(0);
  const submittingRef = useRef(false);
  const requestIdRef = useRef(pendingInputRequest?.inputRequestId ?? null);
  requestIdRef.current = pendingInputRequest?.inputRequestId ?? null;

  useResetOnChange([pendingInputRequest?.inputRequestId ?? null], () => {
    setAnswers({});
    setQuestionIndex(0);
    setSubmissionError(null);
    setComposerDraftSync(undefined);
    submittingRef.current = false;
  });

  const questions = useMemo(
    () =>
      pendingInputRequest
        ? normalizeInputRequestQuestions(pendingInputRequest)
        : [],
    [pendingInputRequest],
  );

  const progress = useMemo(
    () => derivePendingInputProgress(questions, answers, questionIndex),
    [answers, questionIndex, questions],
  );

  const syncComposerText = useCallback((content: string) => {
    syncNonceRef.current += 1;
    setComposerDraftSync({ content, nonce: syncNonceRef.current });
  }, []);

  const onComposerTextChange = useCallback(
    (text: string) => {
      const activeQuestion = progress.activeQuestion;
      if (!activeQuestion) {
        return;
      }
      setAnswers((current) => {
        const prev = current[activeQuestion.id] ?? {
          customAnswer: '',
          selectedOptionIds: [],
        };
        if (prev.customAnswer === text) {
          return current;
        }
        return {
          ...current,
          [activeQuestion.id]: { ...prev, customAnswer: text },
        };
      });
    },
    [progress.activeQuestion],
  );

  const onToggleOption = useCallback(
    (questionId: string, optionId: string): boolean => {
      if (isSubmitting || submittingRef.current) {
        return false;
      }
      const question = questions.find((item) => item.id === questionId);
      if (!question) {
        return false;
      }

      let accepted = true;
      setAnswers((current) => {
        const prev = current[questionId] ?? {
          customAnswer: '',
          selectedOptionIds: [],
        };
        if (question.isMultiSelect) {
          const exists = prev.selectedOptionIds.includes(optionId);
          const limit = question.maxSelections ?? question.options.length;
          if (!exists && prev.selectedOptionIds.length >= limit) {
            accepted = false;
            return current;
          }
          const nextIds = exists
            ? prev.selectedOptionIds.filter((value) => value !== optionId)
            : [...prev.selectedOptionIds, optionId];
          return {
            ...current,
            [questionId]: { ...prev, selectedOptionIds: nextIds },
          };
        }
        return {
          ...current,
          [questionId]: { customAnswer: '', selectedOptionIds: [optionId] },
        };
      });

      if (accepted && !question.isMultiSelect && progress.customAnswer.trim()) {
        syncComposerText('');
      }
      return accepted;
    },
    [isSubmitting, progress.customAnswer, questions, syncComposerText],
  );

  const goPrevious = useCallback(() => {
    setQuestionIndex((current) => {
      const next = Math.max(0, current - 1);
      const targetQuestion = questions[next];
      if (targetQuestion) {
        syncComposerText(answers[targetQuestion.id]?.customAnswer ?? '');
      }
      return next;
    });
  }, [answers, questions, syncComposerText]);

  const onAdvance = useCallback(() => {
    setQuestionIndex((current) => {
      const next = Math.min(current + 1, Math.max(0, questions.length - 1));
      const targetQuestion = questions[next];
      if (targetQuestion) {
        syncComposerText(answers[targetQuestion.id]?.customAnswer ?? '');
      }
      return next;
    });
  }, [answers, questions, syncComposerText]);

  const submitAll = useCallback(async () => {
    if (!pendingInputRequest || isSubmitting || submittingRef.current) {
      return;
    }
    const submission = buildPendingInputSubmission(questions, answers);
    if (!submission) {
      return;
    }

    const requestId = pendingInputRequest.inputRequestId;
    submittingRef.current = true;
    setSubmissionError(null);
    try {
      await onSubmitInputRequest(submission.answer, submission.optionIds);
      if (requestIdRef.current === requestId) {
        syncComposerText('');
      }
    } catch {
      if (requestIdRef.current === requestId) {
        setSubmissionError(translate('failed'));
      }
    } finally {
      if (requestIdRef.current === requestId) {
        submittingRef.current = false;
      }
    }
  }, [
    answers,
    isSubmitting,
    onSubmitInputRequest,
    pendingInputRequest,
    questions,
    syncComposerText,
    translate,
  ]);

  const handlePrimarySubmit = useCallback(() => {
    if (!progress.canAdvance) {
      return;
    }
    if (!progress.isLastQuestion) {
      onAdvance();
      return;
    }
    void submitAll();
  }, [onAdvance, progress.canAdvance, progress.isLastQuestion, submitAll]);

  const isMultiQuestion = progress.totalQuestions > 1;
  const activeIsMultiSelect = progress.activeQuestion?.isMultiSelect === true;
  const useComposerSubmit = Boolean(
    pendingInputRequest && (isMultiQuestion || activeIsMultiSelect),
  );

  const composerAction = useMemo<PendingInputComposerAction | null>(() => {
    if (!pendingInputRequest || !useComposerSubmit) {
      return null;
    }
    return {
      canAdvance: progress.canAdvance,
      isLastQuestion: progress.isLastQuestion,
      isMultiQuestion,
      isSubmitting,
      onPrevious: goPrevious,
      onSubmit: handlePrimarySubmit,
      questionIndex: progress.activeIndex,
      totalQuestions: progress.totalQuestions,
    };
  }, [
    goPrevious,
    handlePrimarySubmit,
    isMultiQuestion,
    isSubmitting,
    pendingInputRequest,
    progress.activeIndex,
    progress.canAdvance,
    progress.isLastQuestion,
    progress.totalQuestions,
    useComposerSubmit,
  ]);

  return {
    answers,
    composerAction,
    composerDraftSync,
    isMultiQuestion,
    onAdvance,
    onComposerTextChange,
    onToggleOption,
    questionIndex: progress.activeIndex,
    submissionError,
    useComposerSubmit,
  };
}
