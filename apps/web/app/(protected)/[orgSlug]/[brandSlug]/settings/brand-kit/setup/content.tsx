'use client';

import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import type {
  BrandInterviewAnswerValue,
  BrandInterviewGroup,
  IBrandInterviewCompleteness,
  IBrandInterviewQuestion,
  IBrandInterviewStep,
} from '@genfeedai/contracts/interfaces';
import { personalizeBrandInterviewExamples } from '@genfeedai/helpers';
import { useAuthedQuery } from '@hooks/auth/use-authed-query/use-authed-query';
import { logger } from '@services/core/logger.service';
import { BrandInterviewService } from '@services/social/brand-interview.service';
import { useQueryClient } from '@tanstack/react-query';
import Card from '@ui/card/Card';
import Container from '@ui/layout/container/Container';
import Loading from '@ui/loading/default/Loading';
import { Button } from '@ui/primitives/button';
import { Form } from '@ui/primitives/form';
import { InlineMessage } from '@ui/primitives/inline-message';
import { Progress } from '@ui/primitives/progress';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@ui/primitives/select';
import { Textarea } from '@ui/primitives/textarea';
import { MetaLine } from '@ui/typography/meta-line';
import { Text } from '@ui/typography/text';
import { Check, Circle, Sparkles } from 'lucide-react';
import { useTranslations } from 'next-intl';
import {
  type FormEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { BrandExampleContext } from '@/features/settings/props/guided-setup-content.props';
import { useBrandDetail } from '@/hooks/pages/use-brand-detail/use-brand-detail';
import { useBrandInterview } from '@/hooks/utils/use-brand-interview/use-brand-interview';
import { useBrandInterviewDraftStore } from '@/store/brand-interview-draft.store';

const LIST_SEPARATOR_PATTERN = /[\n,]/;

const INTERVIEW_CREDIT_COST = 10;

const GROUP_LABELS: Record<BrandInterviewGroup, string> = {
  expert: 'Positioning',
  identity: 'Identity',
  strategy: 'Strategy',
  voice: 'Voice',
};

function parseListDraft(value: string): string[] {
  return value
    .split(LIST_SEPARATOR_PATTERN)
    .map((part) => part.trim())
    .filter(Boolean);
}

function serializeListDraft(items: string[]): string {
  return items.join('\n');
}

function answerValueToDraft(
  value: BrandInterviewAnswerValue | undefined,
): string {
  if (value === undefined) {
    return '';
  }
  if (Array.isArray(value)) {
    return serializeListDraft(value);
  }
  return value;
}

function ProgressBar({ label, percent }: { label: string; percent: number }) {
  return (
    <div className="flex items-center gap-3">
      <Progress
        aria-label={label}
        className="min-w-0 flex-1"
        size="sm"
        value={Math.max(0, Math.min(100, percent))}
      />
      <span className="w-16 shrink-0 text-right text-xs text-muted-foreground">
        {label}
      </span>
    </div>
  );
}

function InlineListAnswer({
  value,
  onChange,
  examples,
  isDisabled,
  brandContext,
}: {
  value: string;
  onChange: (next: string) => void;
  examples?: string[];
  isDisabled?: boolean;
  brandContext: BrandExampleContext;
}) {
  const translate = useTranslations('pages.brandKitSettings.setupFlow');

  const chips = useMemo(() => parseListDraft(value), [value]);
  const personalizedExamples = useMemo(
    () => personalizeBrandInterviewExamples(examples, brandContext),
    [brandContext, examples],
  );

  const removeChip = useCallback(
    (chip: string) => {
      onChange(serializeListDraft(chips.filter((item) => item !== chip)));
    },
    [chips, onChange],
  );

  const appendExample = useCallback(
    (example: string) => {
      if (chips.some((chip) => chip.toLowerCase() === example.toLowerCase())) {
        return;
      }
      onChange(serializeListDraft([...chips, example]));
    },
    [chips, onChange],
  );

  return (
    <div className="flex flex-col gap-3">
      {chips.length > 0 ? (
        <div className="flex flex-wrap gap-1.5">
          {chips.map((chip) => (
            <Button
              key={chip}
              type="button"
              size={ButtonSize.SM}
              variant={ButtonVariant.SECONDARY}
              isDisabled={isDisabled}
              onClick={() => removeChip(chip)}
              className="max-w-full"
              ariaLabel={`Remove ${chip}`}
            >
              <span className="truncate">{chip}</span>
              <span className="text-muted-foreground" aria-hidden>
                ×
              </span>
            </Button>
          ))}
        </div>
      ) : null}

      <Textarea
        id="interview-answer-list"
        aria-label={translate('interviewListAnswer')}
        placeholder={translate('oneItemPerLineOr')}
        className="min-h-32"
        value={value}
        disabled={isDisabled}
        onChange={(event) => onChange(event.target.value)}
      />

      {personalizedExamples.length > 0 ? (
        <div className="flex flex-wrap gap-1.5">
          {personalizedExamples.map((example) => {
            const isSelected = chips.some(
              (chip) => chip.toLowerCase() === example.toLowerCase(),
            );
            return (
              <Button
                key={example}
                type="button"
                size={ButtonSize.SM}
                variant={ButtonVariant.SECONDARY}
                isDisabled={isDisabled || isSelected}
                className="max-w-full"
                onClick={() => appendExample(example)}
              >
                {example}
              </Button>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}

function InlineAnswer({
  question,
  value,
  onChange,
  isDisabled,
  brandContext,
}: {
  question: IBrandInterviewQuestion;
  value: string;
  onChange: (val: string) => void;
  isDisabled?: boolean;
  brandContext: BrandExampleContext;
}) {
  const translate = useTranslations('pages.brandKitSettings.setupFlow');

  const personalizedExamples = useMemo(
    () => personalizeBrandInterviewExamples(question.examples, brandContext),
    [brandContext, question.examples],
  );

  if (question.answerType === 'enum' && question.enumOptions?.length) {
    return (
      <Select
        value={value || undefined}
        onValueChange={onChange}
        disabled={isDisabled}
      >
        <SelectTrigger
          id="interview-answer-enum"
          aria-label={translate('interviewAnswer')}
          className="w-full"
        >
          <SelectValue placeholder={translate('chooseOne')} />
        </SelectTrigger>
        <SelectContent>
          {question.enumOptions.map((opt) => (
            <SelectItem key={opt} value={opt}>
              {opt}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    );
  }

  if (question.answerType === 'list') {
    return (
      <InlineListAnswer
        value={value}
        onChange={onChange}
        examples={question.examples}
        isDisabled={isDisabled}
        brandContext={brandContext}
      />
    );
  }

  return (
    <div className="flex flex-col gap-3">
      <Textarea
        id="interview-answer-text"
        aria-label={translate('interviewAnswer')}
        placeholder={
          personalizedExamples[0] ||
          'Write a full answer — longer answers help agents sound like this brand.'
        }
        className="min-h-40"
        value={value}
        disabled={isDisabled}
        onChange={(event) => onChange(event.target.value)}
      />
      {personalizedExamples.length > 0 ? (
        <div className="flex flex-wrap gap-1.5">
          {personalizedExamples.map((example) => (
            <Button
              key={example}
              type="button"
              size={ButtonSize.SM}
              variant={ButtonVariant.SECONDARY}
              isDisabled={isDisabled}
              className="h-auto max-w-full whitespace-normal text-left"
              onClick={() => onChange(example)}
            >
              {example}
            </Button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

function StepStatusIcon({ status }: { status: IBrandInterviewStep['status'] }) {
  if (status === 'answered') {
    return <Check className="size-3.5 text-primary" aria-hidden />;
  }
  if (status === 'current') {
    return (
      <span
        className="size-2.5 rounded-full bg-primary shadow-[0_0_0_3px_color-mix(in_oklab,var(--primary)_25%,transparent)]"
        aria-hidden
      />
    );
  }
  if (status === 'skipped') {
    return <Circle className="size-3.5 text-muted-foreground/50" aria-hidden />;
  }
  return <Circle className="size-3.5 text-muted-foreground/40" aria-hidden />;
}

function InterviewStepsSidebar({
  steps,
  selectedFieldKey,
  onSelect,
  isDisabled,
}: {
  steps: IBrandInterviewStep[];
  selectedFieldKey: string | null;
  onSelect: (fieldKey: string) => void;
  isDisabled?: boolean;
}) {
  const translate = useTranslations('pages.brandKitSettings.setupFlow');

  const groups = useMemo(() => {
    // Expert Path sessions ask positioning first, mirroring the catalog order.
    const order: BrandInterviewGroup[] = [
      'expert',
      'identity',
      'voice',
      'strategy',
    ];
    return order
      .map((group) => ({
        group,
        items: steps.filter((step) => step.group === group),
      }))
      .filter((entry) => entry.items.length > 0);
  }, [steps]);

  if (steps.length === 0) {
    return null;
  }

  return (
    <Card className="xl:sticky xl:top-4">
      <div className="mb-3 space-y-1">
        <h2 className="text-sm font-semibold">{translate('steps')}</h2>
        <p className="text-xs text-muted-foreground">
          {translate('jumpBackToAnsweredSteps')}
        </p>
      </div>

      <nav aria-label={translate('interviewSteps')} className="space-y-4">
        {groups.map(({ group, items }) => (
          <div key={group} className="space-y-1.5">
            <Text as="p" variant="eyebrow" className="px-1">
              {GROUP_LABELS[group]}
            </Text>
            <ul className="space-y-1">
              {items.map((step, index) => {
                const isSelected = step.fieldKey === selectedFieldKey;
                const isClickable = step.isNavigable && !isDisabled;

                return (
                  <li key={step.fieldKey}>
                    <Button
                      type="button"
                      variant={ButtonVariant.UNSTYLED}
                      withWrapper={false}
                      isDisabled={!isClickable}
                      onClick={() => {
                        if (isClickable) {
                          onSelect(step.fieldKey);
                        }
                      }}
                      className={[
                        'flex w-full items-start gap-2 rounded-md px-2 py-2 text-left transition-colors',
                        isSelected
                          ? 'bg-primary/10 text-foreground'
                          : 'text-muted-foreground hover:bg-muted/40 hover:text-foreground',
                        !step.isNavigable ? 'cursor-default opacity-60' : '',
                      ]
                        .filter(Boolean)
                        .join(' ')}
                      ariaLabel={`${GROUP_LABELS[group]} step ${index + 1}: ${step.label}`}
                    >
                      <span className="mt-0.5 flex size-5 shrink-0 items-center justify-center">
                        <StepStatusIcon status={step.status} />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block text-xs font-medium leading-snug text-foreground">
                          {step.label.length > 72
                            ? `${step.label.slice(0, 72)}…`
                            : step.label}
                        </span>
                        {step.answerPreview ? (
                          <span className="mt-0.5 block truncate text-2xs text-muted-foreground">
                            {step.answerPreview}
                          </span>
                        ) : null}
                        {step.status === 'current' ? (
                          <Text
                            variant="eyebrow"
                            color="primary"
                            className="mt-0.5 block"
                          >
                            {translate('current')}
                          </Text>
                        ) : null}
                        {step.status === 'skipped' ? (
                          <Text variant="eyebrow" className="mt-0.5 block">
                            {translate('skipped')}
                          </Text>
                        ) : null}
                      </span>
                    </Button>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </nav>
    </Card>
  );
}

/**
 * Brand interview — one question at a time on the full main canvas, with a
 * secondary steps rail for revisiting answers. Drafts live in Zustand
 * (localStorage) so a refresh does not wipe mid-type answers.
 */
export default function BrandGuidedSetupPage() {
  const translate = useTranslations('pages.brandKitSettings');

  return (
    <Container label={translate('guidedSetup')} icon={Sparkles}>
      <BrandGuidedSetup />
    </Container>
  );
}

function BrandGuidedSetup() {
  const translate = useTranslations('pages.brandKitSettings.setupFlow');

  const { brand, brandId, hasBrandId, isLoading, handleRefreshBrand } =
    useBrandDetail();

  const {
    status,
    currentQuestion,
    progress,
    completenessScore,
    isLoading: isInterviewLoading,
    error,
    steps,
    answeredFields,
    startInterview,
    submitAnswer,
    skipQuestion,
  } = useBrandInterview(brandId || null);

  // The completeness score is cached per brand, so reopening the interview
  // paints it at once; a finished interview invalidates it.
  const queryClient = useQueryClient();
  const completenessQuery = useAuthedQuery<
    BrandInterviewService,
    IBrandInterviewCompleteness
  >({
    enabled: Boolean(brandId) && status === 'idle',
    queryFn: async (service, signal) => {
      try {
        return await service.getCompleteness(brandId, signal);
      } catch (err: unknown) {
        if (
          !signal.aborted &&
          !(err instanceof Error && err.name === 'AbortError')
        ) {
          logger.error('Failed to load interview score', err);
        }
        throw err;
      }
    },
    queryKey: ['brand-interview-completeness', brandId],
    service: (token: string) => BrandInterviewService.getInstance(token),
  });
  const idleScore = completenessQuery.data?.overallScore ?? null;

  const [selectedFieldKey, setSelectedFieldKey] = useState<string | null>(null);

  const frontierFieldKey = currentQuestion?.fieldKey ?? null;

  // Tracks the frontier this effect last saw, so it can tell "the user is
  // passively following the interview" (selection === the old frontier) from
  // "the user deliberately opened a past step via the rail" (selection
  // predates the frontier changing). Without this, answering the current
  // question makes buildSteps() mark it `isNavigable: true` (answered steps
  // stay navigable), so the naive "is the previous selection still
  // navigable?" check kept the view pinned on the just-answered question
  // instead of advancing — see #5391.
  const lastFrontierFieldKeyRef = useRef<string | null>(null);
  // use-effect-audit: ignore moves the selected question forward when the interview frontier advances
  useEffect(() => {
    if (!frontierFieldKey) {
      return;
    }

    const previousFrontier = lastFrontierFieldKeyRef.current;
    lastFrontierFieldKeyRef.current = frontierFieldKey;

    setSelectedFieldKey((previous) => {
      const wasFollowingFrontier = !previous || previous === previousFrontier;
      if (wasFollowingFrontier) {
        return frontierFieldKey;
      }
      const stillNavigable = steps.some(
        (step) => step.fieldKey === previous && step.isNavigable,
      );
      return stillNavigable ? previous : frontierFieldKey;
    });
  }, [frontierFieldKey, steps]);

  const selectedStep = useMemo(
    () => steps.find((step) => step.fieldKey === selectedFieldKey) ?? null,
    [selectedFieldKey, steps],
  );

  const activeQuestion = selectedStep?.question ?? currentQuestion ?? null;
  const fieldKey = activeQuestion?.fieldKey;
  const isEditingPastAnswer =
    Boolean(fieldKey) &&
    Boolean(frontierFieldKey) &&
    fieldKey !== frontierFieldKey;

  const answerValue = useBrandInterviewDraftStore((state) =>
    brandId && fieldKey ? state.getAnswer(brandId, fieldKey) : '',
  );
  const setDraftAnswer = useBrandInterviewDraftStore(
    (state) => state.setAnswer,
  );
  const clearDraftAnswer = useBrandInterviewDraftStore(
    (state) => state.clearAnswer,
  );
  const clearBrandDrafts = useBrandInterviewDraftStore(
    (state) => state.clearBrand,
  );

  // use-effect-audit: ignore seeds the draft store from server answers when opening a past step with an empty draft
  useEffect(() => {
    if (!brandId || !fieldKey) {
      return;
    }
    const existingDraft = useBrandInterviewDraftStore
      .getState()
      .getAnswer(brandId, fieldKey);
    if (existingDraft.trim()) {
      return;
    }
    const saved = answerValueToDraft(answeredFields[fieldKey]);
    if (saved) {
      setDraftAnswer(brandId, fieldKey, saved);
    }
  }, [answeredFields, brandId, fieldKey, setDraftAnswer]);

  const setAnswerValue = useCallback(
    (value: string) => {
      if (!brandId || !fieldKey) {
        return;
      }
      setDraftAnswer(brandId, fieldKey, value);
    },
    [brandId, fieldKey, setDraftAnswer],
  );

  const handleInterviewComplete = useCallback(() => {
    if (brandId) {
      clearBrandDrafts(brandId);
      void queryClient.invalidateQueries({
        queryKey: ['brand-interview-completeness', brandId],
      });
    }
    void handleRefreshBrand();
  }, [brandId, clearBrandDrafts, handleRefreshBrand, queryClient]);

  // use-effect-audit: ignore runs the interview completion handler once the status turns complete
  useEffect(() => {
    if (status === 'complete') {
      handleInterviewComplete();
    }
  }, [status, handleInterviewComplete]);

  const handleSubmit = useCallback(async () => {
    if (!brandId || !activeQuestion) {
      return;
    }
    const trimmed = answerValue.trim();
    if (!trimmed) {
      return;
    }

    const submitFieldKey = isEditingPastAnswer
      ? activeQuestion.fieldKey
      : undefined;

    await submitAnswer(trimmed, submitFieldKey);
    clearDraftAnswer(brandId, activeQuestion.fieldKey);

    if (isEditingPastAnswer) {
      // Stay on this step so the user can confirm the saved answer; frontier
      // remains available in the steps rail under Current.
      setSelectedFieldKey(activeQuestion.fieldKey);
    }
  }, [
    activeQuestion,
    answerValue,
    brandId,
    clearDraftAnswer,
    isEditingPastAnswer,
    submitAnswer,
  ]);

  const handleSkip = useCallback(async () => {
    if (!brandId || !currentQuestion || isEditingPastAnswer) {
      return;
    }
    await skipQuestion();
    clearDraftAnswer(brandId, currentQuestion.fieldKey);
  }, [
    brandId,
    clearDraftAnswer,
    currentQuestion,
    isEditingPastAnswer,
    skipQuestion,
  ]);

  const handleFormSubmit = useCallback(
    (event: FormEvent) => {
      event.preventDefault();
      void handleSubmit();
    },
    [handleSubmit],
  );

  const handleSelectStep = useCallback((nextFieldKey: string) => {
    setSelectedFieldKey(nextFieldKey);
  }, []);

  const brandContext = useMemo<BrandExampleContext>(
    () => ({
      brandName: brand?.label || brand?.slug,
      description: brand?.description,
    }),
    [brand?.description, brand?.label, brand?.slug],
  );

  if (!hasBrandId || isLoading) {
    return <Loading isFullSize={false} />;
  }

  if (!brand) {
    return (
      <Card>
        <p className="text-sm text-muted-foreground">
          {translate('brandNotFound')}
        </p>
      </Card>
    );
  }

  if (status === 'idle') {
    return (
      <div className="space-y-4">
        <Card>
          <div className="flex flex-col gap-4 md:flex-row md:items-start md:justify-between">
            <div className="space-y-2">
              <Text as="p" variant="eyebrow">
                {translate('brandContext')}
              </Text>
              <h2 className="text-xl font-semibold tracking-tight text-balance">
                {translate('interviewTitle', {
                  brand: brand.label || translate('thisBrand'),
                })}
              </h2>
              <p className="max-w-2xl text-sm text-muted-foreground">
                {translate('fillIdentityVoiceAndStrategy')}
              </p>
            </div>
            <Button
              size={ButtonSize.SM}
              className="shrink-0"
              isDisabled={isInterviewLoading}
              isLoading={isInterviewLoading}
              onClick={() => {
                void startInterview();
              }}
              icon={<Sparkles className="size-3.5" />}
            >
              {translate('startInterview')}
            </Button>
          </div>

          <div className="mt-6 max-w-xl space-y-3">
            {idleScore !== null ? (
              <ProgressBar label={`${idleScore}%`} percent={idleScore} />
            ) : null}
            <p className="text-xs text-muted-foreground">
              {translate('newInterviewCost', {
                credits: INTERVIEW_CREDIT_COST,
              })}
            </p>
            {error ? <InlineMessage tone="error">{error}</InlineMessage> : null}
          </div>
        </Card>
      </div>
    );
  }

  if (status === 'complete') {
    return (
      <div className="space-y-4">
        <Card>
          <div className="flex flex-col gap-4 md:flex-row md:items-start md:justify-between">
            <div className="space-y-2">
              <Text as="p" variant="eyebrow">
                {translate('brandContext')}
              </Text>
              <h2 className="text-xl font-semibold tracking-tight text-balance">
                {translate('interviewComplete')}
              </h2>
              <p className="text-sm text-muted-foreground">
                {translate('brandContextUpdated', { score: completenessScore })}
              </p>
            </div>
            <Button
              size={ButtonSize.SM}
              onClick={() => {
                window.location.reload();
              }}
            >
              {translate('runAgain')}
            </Button>
          </div>
          <div className="mt-6 max-w-xl">
            <ProgressBar
              label={`${completenessScore}%`}
              percent={completenessScore}
            />
          </div>
        </Card>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="grid gap-6 xl:grid-cols-[minmax(0,1.4fr)_minmax(280px,0.75fr)]">
        <Card>
          <div className="mb-6 space-y-3">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="space-y-1">
                <Text as="p" variant="eyebrow">
                  {translate('brandContext')}
                </Text>
                <h2 className="text-xl font-semibold tracking-tight text-balance">
                  {brand.label || 'Brand interview'}
                </h2>
                <MetaLine
                  as="p"
                  size="sm"
                  items={[
                    progress
                      ? `${progress.answeredFields} of ${progress.totalFields} answered`
                      : 'One question at a time. Drafts survive refresh.',
                    isEditingPastAnswer ? 'Editing a previous answer' : null,
                  ]}
                />
              </div>
            </div>
            {progress ? (
              <ProgressBar
                label={`${progress.percentComplete}%`}
                percent={progress.percentComplete}
              />
            ) : null}
          </div>

          {activeQuestion ? (
            <Form spacing="section" onSubmit={handleFormSubmit}>
              <div className="space-y-2">
                <Text as="p" variant="eyebrow">
                  <MetaLine
                    isInline
                    items={[
                      GROUP_LABELS[activeQuestion.group] ??
                        activeQuestion.group,
                      activeQuestion.isRequired ? 'required' : null,
                    ]}
                  />
                </Text>
                <h2 className="text-lg font-semibold leading-snug text-foreground">
                  {activeQuestion.questionText}
                </h2>
                {activeQuestion.hint ? (
                  <p className="max-w-3xl text-sm text-muted-foreground">
                    {activeQuestion.hint}
                  </p>
                ) : null}
              </div>

              <InlineAnswer
                question={activeQuestion}
                value={answerValue}
                onChange={setAnswerValue}
                isDisabled={isInterviewLoading}
                brandContext={brandContext}
              />

              {error ? (
                <InlineMessage tone="error">{error}</InlineMessage>
              ) : null}

              <div className="flex flex-wrap items-center gap-2 pt-1">
                <Button
                  type="submit"
                  size={ButtonSize.SM}
                  isDisabled={isInterviewLoading || !answerValue.trim()}
                  isLoading={isInterviewLoading}
                >
                  {isEditingPastAnswer ? 'Save answer' : 'Continue'}
                </Button>
                {!isEditingPastAnswer ? (
                  <Button
                    type="button"
                    size={ButtonSize.SM}
                    variant={ButtonVariant.GHOST}
                    isDisabled={isInterviewLoading}
                    onClick={() => {
                      void handleSkip();
                    }}
                  >
                    {translate('skip')}
                  </Button>
                ) : (
                  <Button
                    type="button"
                    size={ButtonSize.SM}
                    variant={ButtonVariant.GHOST}
                    isDisabled={isInterviewLoading || !frontierFieldKey}
                    onClick={() => {
                      if (frontierFieldKey) {
                        setSelectedFieldKey(frontierFieldKey);
                      }
                    }}
                  >
                    {translate('backToCurrent')}
                  </Button>
                )}
              </div>
            </Form>
          ) : (
            <Loading isFullSize={false} />
          )}
        </Card>

        <InterviewStepsSidebar
          steps={steps}
          selectedFieldKey={selectedFieldKey}
          onSelect={handleSelectStep}
          isDisabled={isInterviewLoading}
        />
      </div>
    </div>
  );
}
