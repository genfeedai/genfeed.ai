import type { AgentInputRequestOverlayProps } from '@genfeedai/agent/components/agent-input-request-overlay.types';
import {
  buildPendingInputSubmission,
  derivePendingInputProgress,
  isComposerFocusedSnapshot,
  isMacPlatform,
  normalizeInputRequestQuestions,
  type PendingInputDraftAnswer,
  resolveOptionShortcutDigit,
  subscribeToComposerFocus,
} from '@genfeedai/agent/utils/pending-input-request.util';
import {
  ButtonSize,
  ButtonVariant,
  CardGap,
  CardPadding,
  CardVariant,
} from '@genfeedai/contracts';
import { cn } from '@helpers/formatting/cn/cn.util';
import { useResetOnChange } from '@hooks/utils/use-reset-on-change/use-reset-on-change';
import Card from '@ui/card/Card';
import { Badge } from '@ui/primitives/badge';
import { Button } from '@ui/primitives/button';
import { Kbd } from '@ui/primitives/kbd';
import { Textarea } from '@ui/primitives/textarea';
import { Text } from '@ui/typography/text';
import { Check, ChevronDown, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import {
  type ReactElement,
  useCallback,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';

const AUTO_ADVANCE_DELAY_MS = 200;

function OptionRadio({ checked }: { checked: boolean }): ReactElement {
  return (
    <span
      aria-hidden="true"
      className={cn(
        'relative inline-flex size-4 shrink-0 items-center justify-center rounded-full border transition-colors',
        checked
          ? 'border-primary bg-primary'
          : 'border-foreground/50 bg-background',
      )}
    >
      {checked ? (
        <span className="size-1.5 rounded-full bg-primary-foreground" />
      ) : null}
    </span>
  );
}

function OptionCheckbox({ checked }: { checked: boolean }): ReactElement {
  return (
    <span
      aria-hidden="true"
      className={cn(
        'relative inline-flex size-4 shrink-0 items-center justify-center rounded border transition-colors',
        checked
          ? 'border-primary bg-primary text-primary-foreground'
          : 'border-foreground/50 bg-background',
      )}
    >
      {checked ? <Check className="size-2.5 stroke-[3]" /> : null}
    </span>
  );
}

export function AgentInputRequestOverlay({
  answers: controlledAnswers,
  hasExternalSubmit = false,
  hiddenOptionIds,
  isSubmitting = false,
  onAdvance,
  onDismiss,
  onSubmit,
  onToggleOption,
  questionIndex: controlledQuestionIndex,
  request,
  submissionError: controlledSubmissionError,
  variant = 'inline',
}: AgentInputRequestOverlayProps): ReactElement {
  const translate = useTranslations('agent.inputRequest');
  const isComposer = variant === 'composer';
  const isControlled = controlledAnswers !== undefined;

  const questions = useMemo(
    () => normalizeInputRequestQuestions(request, hiddenOptionIds),
    [hiddenOptionIds, request],
  );
  const [localAnswers, setLocalAnswers] = useState<
    Record<string, PendingInputDraftAnswer>
  >({});
  const [localQuestionIndex, setLocalQuestionIndex] = useState(0);
  const [localSubmissionError, setLocalSubmissionError] = useState<
    string | null
  >(null);
  const [collapsedQuestionId, setCollapsedQuestionId] = useState<string | null>(
    null,
  );
  const [submittedSingleOptionId, setSubmittedSingleOptionId] = useState<
    string | null
  >(null);

  const submittingRef = useRef(false);
  const requestIdRef = useRef(request.inputRequestId);
  requestIdRef.current = request.inputRequestId;
  const autoAdvanceTimerRef = useRef<number | null>(null);

  const clearAutoAdvance = useCallback(() => {
    if (autoAdvanceTimerRef.current !== null) {
      window.clearTimeout(autoAdvanceTimerRef.current);
      autoAdvanceTimerRef.current = null;
    }
  }, []);

  useResetOnChange([request.inputRequestId], () => {
    clearAutoAdvance();
    setLocalAnswers({});
    setLocalQuestionIndex(0);
    setLocalSubmissionError(null);
    setCollapsedQuestionId(null);
    setSubmittedSingleOptionId(null);
    submittingRef.current = false;
  });

  const answers = isControlled ? controlledAnswers : localAnswers;
  const questionIndex = controlledQuestionIndex ?? localQuestionIndex;
  const submissionError =
    controlledSubmissionError !== undefined
      ? controlledSubmissionError
      : localSubmissionError;

  const progress = useMemo(
    () => derivePendingInputProgress(questions, answers, questionIndex),
    [answers, questionIndex, questions],
  );
  const activeQuestion = progress.activeQuestion;
  const isMultiQuestion = progress.totalQuestions > 1;
  const isCollapsed =
    isComposer &&
    collapsedQuestionId !== null &&
    collapsedQuestionId === activeQuestion?.id;

  const composerFocused = useSyncExternalStore(
    subscribeToComposerFocus,
    isComposerFocusedSnapshot,
    () => false,
  );

  const submitAnswer = useCallback(
    async (
      answer: string,
      optionId: string | null = null,
      optionIds?: string[],
    ): Promise<void> => {
      const trimmed = answer.trim();
      if (!trimmed || isSubmitting || submittingRef.current) {
        return;
      }
      const requestId = request.inputRequestId;
      submittingRef.current = true;
      if (optionId) {
        setSubmittedSingleOptionId(optionId);
      }
      setLocalSubmissionError(null);
      try {
        if (optionIds) {
          await onSubmit(trimmed, optionIds);
        } else if (optionId) {
          await onSubmit(trimmed, [optionId]);
        } else {
          await onSubmit(trimmed);
        }
      } catch {
        if (requestIdRef.current === requestId) {
          setSubmittedSingleOptionId(null);
          setLocalSubmissionError(translate('failed'));
        }
      } finally {
        if (requestIdRef.current === requestId) {
          submittingRef.current = false;
        }
      }
    },
    [isSubmitting, onSubmit, request.inputRequestId, translate],
  );

  const advanceQuestion = useCallback(() => {
    if (onAdvance) {
      onAdvance();
      return;
    }
    setLocalQuestionIndex((current) =>
      Math.min(current + 1, Math.max(0, questions.length - 1)),
    );
  }, [onAdvance, questions.length]);

  const handleOptionSelect = useCallback(
    (optionId: string) => {
      if (!activeQuestion || isSubmitting || submittingRef.current) {
        return;
      }
      const option = activeQuestion.options.find(
        (item) => item.id === optionId,
      );
      if (!option) {
        return;
      }

      const isImmediateOption =
        activeQuestion.submitImmediatelyOptionIds.includes(optionId);

      // Immediate-submit options (e.g. "Skip" in onboarding) bypass multi-select limits.
      if (isImmediateOption) {
        clearAutoAdvance();
        void submitAnswer(option.label, option.id);
        return;
      }

      // Single-select, single-question: submit immediately on click/key.
      if (!activeQuestion.isMultiSelect && !isMultiQuestion) {
        clearAutoAdvance();
        void submitAnswer(option.label, option.id);
        return;
      }

      if (onToggleOption) {
        const accepted = onToggleOption(activeQuestion.id, optionId);
        if (!accepted) {
          return;
        }
      } else {
        setLocalAnswers((current) => {
          const prev = current[activeQuestion.id] ?? {
            customAnswer: '',
            selectedOptionIds: [],
          };
          if (activeQuestion.isMultiSelect) {
            const exists = prev.selectedOptionIds.includes(optionId);
            const limit =
              activeQuestion.maxSelections ?? activeQuestion.options.length;
            if (!exists && prev.selectedOptionIds.length >= limit) {
              return current;
            }
            const nextIds = exists
              ? prev.selectedOptionIds.filter((value) => value !== optionId)
              : [...prev.selectedOptionIds, optionId];
            return {
              ...current,
              [activeQuestion.id]: { ...prev, selectedOptionIds: nextIds },
            };
          }
          return {
            ...current,
            [activeQuestion.id]: {
              customAnswer: '',
              selectedOptionIds: [optionId],
            },
          };
        });
      }

      // Multi-question single-select: brief optimistic tick, then auto-advance if not final.
      if (!activeQuestion.isMultiSelect && !progress.isLastQuestion) {
        clearAutoAdvance();
        autoAdvanceTimerRef.current = window.setTimeout(() => {
          autoAdvanceTimerRef.current = null;
          advanceQuestion();
        }, AUTO_ADVANCE_DELAY_MS);
      }
    },
    [
      activeQuestion,
      advanceQuestion,
      clearAutoAdvance,
      isMultiQuestion,
      isSubmitting,
      onToggleOption,
      progress.isLastQuestion,
      submitAnswer,
    ],
  );

  // Keep latest shortcut handler in a ref so the React 19 ref-cleanup listener
  // never misses updates and never requires useEffect.
  const shortcutStateRef = useRef({
    activeQuestion,
    disabled: isSubmitting || isCollapsed || !isComposer,
    handleOptionSelect,
  });
  shortcutStateRef.current = {
    activeQuestion,
    disabled: isSubmitting || isCollapsed || !isComposer,
    handleOptionSelect,
  };

  const attachShortcutListener = useCallback(
    (node: HTMLDivElement | null) => {
      if (!node || typeof document === 'undefined') {
        return;
      }
      const onKeyDown = (event: KeyboardEvent) => {
        const current = shortcutStateRef.current;
        if (current.disabled || !current.activeQuestion) {
          return;
        }
        const digit = resolveOptionShortcutDigit(event);
        if (Number.isNaN(digit)) {
          return;
        }
        const option = current.activeQuestion.options[digit - 1];
        if (!option) {
          return;
        }
        event.preventDefault();
        if (event.repeat) {
          return;
        }
        current.handleOptionSelect(option.id);
      };
      document.addEventListener('keydown', onKeyDown);
      return () => {
        document.removeEventListener('keydown', onKeyDown);
        clearAutoAdvance();
      };
    },
    [clearAutoAdvance],
  );

  if (!activeQuestion) {
    return <div className="hidden" />;
  }

  const customAnswerActive = progress.customAnswer.trim().length > 0;
  const recommendedLabel =
    activeQuestion.options.find(
      (option) => option.id === activeQuestion.recommendedOptionId,
    )?.label ?? '';

  // Docked above the prompt bar, the composer is the free-text box.
  const hasInlineFreeTextField = activeQuestion.allowFreeText && !isComposer;
  const shouldShowInlineSubmitFooter =
    hasInlineFreeTextField ||
    (!hasExternalSubmit && (activeQuestion.isMultiSelect || isMultiQuestion));

  const shortcutPrefix =
    isComposer && composerFocused ? (isMacPlatform() ? '⌥' : 'Alt+') : '';

  const visibleOptions = activeQuestion.options.filter(
    (option) =>
      activeQuestion.isMultiSelect ||
      isMultiQuestion ||
      !submittedSingleOptionId ||
      option.id === submittedSingleOptionId,
  );

  const handleInlineFooterConfirm = () => {
    if (isMultiQuestion && !progress.isLastQuestion) {
      advanceQuestion();
      return;
    }

    const submission = buildPendingInputSubmission(questions, answers);
    if (submission) {
      void submitAnswer(submission.answer, null, submission.optionIds);
      return;
    }

    if (hasInlineFreeTextField && !activeQuestion.isMultiSelect) {
      const fallback =
        activeQuestion.options.find(
          (item) => item.id === activeQuestion.recommendedOptionId,
        ) ?? activeQuestion.options[0];
      if (fallback) {
        void submitAnswer(fallback.label, fallback.id);
      }
    }
  };

  const optionRows = (
    <div className="-mx-1.5 flex flex-col gap-0.5">
      {visibleOptions.map((option, index) => {
        const isRecommended = option.id === activeQuestion.recommendedOptionId;
        const isImmediateOption =
          activeQuestion.submitImmediatelyOptionIds.includes(option.id);
        const isSelected =
          submittedSingleOptionId === option.id ||
          (!customAnswerActive &&
            progress.selectedOptionIds.includes(option.id));
        const isAtSelectionLimit =
          activeQuestion.isMultiSelect &&
          !isImmediateOption &&
          !isSelected &&
          progress.selectedOptionIds.length >=
            (activeQuestion.maxSelections ?? activeQuestion.options.length);

        return (
          <Button
            key={`${activeQuestion.id}:${option.id}`}
            variant={ButtonVariant.UNSTYLED}
            withWrapper={false}
            isDisabled={isSubmitting || isAtSelectionLimit}
            aria-pressed={isSelected}
            onClick={() => handleOptionSelect(option.id)}
            className={cn(
              'group flex w-full items-start gap-2.5 rounded-lg px-2 py-1.5 text-left transition-colors',
              'hover:bg-foreground/5 disabled:cursor-not-allowed disabled:opacity-50',
              isSelected
                ? 'bg-foreground/5 text-foreground'
                : 'text-foreground/80',
            )}
          >
            <span className="pointer-events-none flex h-5 shrink-0 items-center">
              {activeQuestion.isMultiSelect ? (
                <OptionCheckbox checked={isSelected} />
              ) : (
                <OptionRadio checked={isSelected} />
              )}
            </span>

            <span className="flex min-w-0 flex-1 flex-col gap-0.5">
              <span className="flex flex-wrap items-center gap-1.5">
                <span className="text-sm font-medium leading-5 text-foreground">
                  {option.label}
                </span>
                {isRecommended ? (
                  <Badge variant="secondary">{translate('recommended')}</Badge>
                ) : null}
              </span>
              {option.description && option.description !== option.label ? (
                <span className="text-xs leading-4 text-muted-foreground">
                  {option.description}
                </span>
              ) : null}
            </span>

            {index < 9 ? (
              <span
                aria-hidden="true"
                className="flex h-5 shrink-0 items-center justify-end"
              >
                <Kbd
                  variant="subtle"
                  size="xs"
                  className="rounded border border-border"
                >
                  {`${shortcutPrefix}${index + 1}`}
                </Kbd>
              </span>
            ) : null}
          </Button>
        );
      })}
    </div>
  );

  const errorBlock = submissionError ? (
    <p role="alert" className="mt-2 text-xs text-destructive">
      {submissionError}
    </p>
  ) : null;

  const inlineFooter = shouldShowInlineSubmitFooter ? (
    <div className="mt-3 flex items-center justify-end gap-2">
      {isMultiQuestion && !progress.isFirstQuestion ? (
        <Button
          size={ButtonSize.SM}
          variant={ButtonVariant.SECONDARY}
          withWrapper={false}
          isDisabled={isSubmitting}
          onClick={() =>
            setLocalQuestionIndex((current) => Math.max(0, current - 1))
          }
        >
          {translate('previous')}
        </Button>
      ) : null}
      <Button
        size={ButtonSize.SM}
        withWrapper={false}
        onClick={handleInlineFooterConfirm}
        isDisabled={
          isSubmitting ||
          (isMultiQuestion && !progress.isLastQuestion
            ? !progress.canAdvance
            : !customAnswerActive &&
              (activeQuestion.isMultiSelect || isMultiQuestion
                ? !progress.canAdvance
                : !activeQuestion.options.length))
        }
      >
        {isMultiQuestion && !progress.isLastQuestion
          ? translate('next')
          : customAnswerActive && hasInlineFreeTextField
            ? translate('useAnswer')
            : translate('submit')}
      </Button>
    </div>
  ) : null;

  if (isComposer) {
    const headerLabel =
      activeQuestion.header.trim() ||
      translate(
        activeQuestion.isMultiSelect ? 'chooseMultiple' : 'interaction',
      );

    return (
      <div
        ref={attachShortcutListener}
        data-testid="agent-input-request-drawer"
        className="relative z-0 mx-auto -mb-3 w-[calc(100%-1rem)]"
      >
        {/* Layered 1-step surface contrast: bg-card sits visibly tucked behind the bg-accent prompt bar. */}
        <div className="overflow-hidden rounded-t-2xl border border-b-0 border-border bg-card pb-4 shadow-sm">
          <div className="flex items-center justify-between gap-2 px-4 pt-2 pb-1">
            <button
              type="button"
              aria-expanded={!isCollapsed}
              data-testid="agent-input-request-toggle"
              onClick={() =>
                setCollapsedQuestionId((current) =>
                  current === activeQuestion.id ? null : activeQuestion.id,
                )
              }
              className="flex min-w-0 flex-1 items-center gap-1.5 rounded-md py-0.5 text-left transition-colors hover:text-foreground"
            >
              <span
                role="heading"
                aria-level={3}
                className={cn(
                  'min-w-0 text-xs font-medium text-muted-foreground',
                  isCollapsed ? 'max-w-[45%] truncate' : 'break-words',
                )}
              >
                {headerLabel}
              </span>
              {isCollapsed ? (
                <>
                  <span
                    aria-hidden="true"
                    className="shrink-0 text-muted-foreground/50"
                  >
                    {/* ui-guard-allow:meta-line-separator -- the dot sits between two flex cells that truncate on their own */}
                    ·
                  </span>
                  <span className="min-w-0 flex-1 truncate text-xs text-foreground/80">
                    {activeQuestion.prompt}
                  </span>
                </>
              ) : null}
            </button>

            <div className="flex shrink-0 items-center gap-0.5">
              {isMultiQuestion ? (
                <span
                  data-testid="agent-input-request-counter"
                  className="px-1 text-xs font-medium tabular-nums text-muted-foreground"
                >
                  {progress.activeIndex + 1}/{progress.totalQuestions}
                </span>
              ) : null}

              <Button
                ariaLabel={
                  isCollapsed ? translate('expand') : translate('collapse')
                }
                icon={
                  <ChevronDown
                    aria-hidden="true"
                    className={cn(
                      'size-3.5 transition-transform duration-150',
                      isCollapsed && 'rotate-180',
                    )}
                  />
                }
                onClick={() =>
                  setCollapsedQuestionId((current) =>
                    current === activeQuestion.id ? null : activeQuestion.id,
                  )
                }
                size={ButtonSize.MICRO}
                tooltip={
                  isCollapsed ? translate('expand') : translate('collapse')
                }
                variant={ButtonVariant.GHOST}
                withWrapper={false}
              />

              {request.dismissible && onDismiss ? (
                <Button
                  ariaLabel={translate('dismiss')}
                  icon={<X aria-hidden="true" className="size-3.5" />}
                  isDisabled={isSubmitting}
                  onClick={() => onDismiss(request.inputRequestId)}
                  size={ButtonSize.MICRO}
                  tooltip={translate('dismiss')}
                  variant={ButtonVariant.GHOST}
                  withWrapper={false}
                />
              ) : null}
            </div>
          </div>

          {!isCollapsed ? (
            <div className="max-h-[min(40dvh,22rem)] overflow-y-auto overscroll-contain px-4 pb-1">
              <p className="pt-0.5 pb-2 text-sm leading-5 text-foreground/90">
                {activeQuestion.prompt}
              </p>
              {activeQuestion.options.length > 0 ? optionRows : null}
              {errorBlock}
              {inlineFooter}
            </div>
          ) : null}
        </div>
      </div>
    );
  }

  return (
    <div className="w-full">
      <Card
        variant={CardVariant.BORDERED}
        padding={CardPadding.MD}
        gap={CardGap.NONE}
        className="w-full"
      >
        <div className="mb-3 flex items-start justify-between gap-2">
          <div className="min-w-0">
            <Text as="p" variant="eyebrow" className="mb-1">
              {translate(
                activeQuestion.isMultiSelect ? 'chooseMultiple' : 'interaction',
              )}
            </Text>
            <h3 className="text-sm font-semibold text-foreground">
              {activeQuestion.header}
            </h3>
            <p className="mt-1 text-xs leading-5 text-foreground/70">
              {activeQuestion.prompt}
            </p>
          </div>
          {isMultiQuestion ? (
            <span className="shrink-0 text-xs font-medium tabular-nums text-muted-foreground">
              {progress.activeIndex + 1}/{progress.totalQuestions}
            </span>
          ) : null}
        </div>

        {activeQuestion.options.length > 0 ? optionRows : null}
        {errorBlock}

        {hasInlineFreeTextField ? (
          <div className="mt-3">
            <Text as="p" variant="eyebrow" className="mb-1">
              {translate('other')}
            </Text>
            <Textarea
              disabled={isSubmitting}
              aria-label={translate('other')}
              value={progress.customAnswer}
              onChange={(event) => {
                const value = event.target.value;
                setLocalAnswers((current) => {
                  const prev = current[activeQuestion.id] ?? {
                    customAnswer: '',
                    selectedOptionIds: [],
                  };
                  return {
                    ...current,
                    [activeQuestion.id]: { ...prev, customAnswer: value },
                  };
                });
              }}
              placeholder={
                recommendedLabel
                  ? translate('placeholderRecommended', {
                      recommended: recommendedLabel,
                    })
                  : translate('placeholder')
              }
              className="min-h-20 resize-none border-border bg-background px-3 py-2 text-sm placeholder:text-muted-foreground focus:border-primary/50"
            />
          </div>
        ) : null}

        {inlineFooter}
      </Card>
    </div>
  );
}
