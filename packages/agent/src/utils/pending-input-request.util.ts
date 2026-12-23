import type {
  AgentInputOption,
  AgentInputRequest,
} from '@genfeedai/agent/models/agent-chat.model';
import { resolveInputQuestionHeader } from '@genfeedai/contracts/interfaces';

export interface NormalizedInputQuestion {
  allowFreeText: boolean;
  header: string;
  id: string;
  isMultiSelect: boolean;
  maxSelections?: number;
  options: AgentInputOption[];
  prompt: string;
  recommendedOptionId?: string;
  submitImmediatelyOptionIds: readonly string[];
}

export interface PendingInputDraftAnswer {
  customAnswer: string;
  selectedOptionIds: string[];
}

export interface PendingInputProgress {
  activeIndex: number;
  activeQuestion: NormalizedInputQuestion | null;
  canAdvance: boolean;
  customAnswer: string;
  isComplete: boolean;
  isFirstQuestion: boolean;
  isLastQuestion: boolean;
  selectedOptionIds: string[];
  totalQuestions: number;
}

const EMPTY_DRAFT: PendingInputDraftAnswer = {
  customAnswer: '',
  selectedOptionIds: [],
};

const DIGIT_CODE_PATTERN = /^Digit([1-9])$/;
const MAC_PLATFORM_PATTERN = /mac|iphone|ipad|ipod/i;
const PRINTABLE_ASCII_PATTERN = /^[!-/:-~]$/;

function readSubmitImmediatelyOptionIds(
  metadata: Record<string, unknown> | undefined,
): readonly string[] {
  const raw = metadata?.submitImmediatelyOptionIds;
  if (!Array.isArray(raw)) {
    return [];
  }
  return raw.filter((value): value is string => typeof value === 'string');
}

export function normalizeInputRequestQuestions(
  request: AgentInputRequest,
  hiddenOptionIds?: readonly string[],
): NormalizedInputQuestion[] {
  const hidden = new Set(hiddenOptionIds ?? []);
  const submitImmediatelyOptionIds = readSubmitImmediatelyOptionIds(
    request.metadata,
  );
  const filterOptions = (
    options: readonly AgentInputOption[] | undefined,
  ): AgentInputOption[] =>
    (options ?? []).filter((option) => !hidden.has(option.id));

  if (request.questions && request.questions.length > 0) {
    return request.questions.map((question, index) => ({
      allowFreeText: question.allowFreeText ?? request.allowFreeText !== false,
      header: resolveInputQuestionHeader(question, index),
      id: question.id,
      isMultiSelect: question.isMultiSelect === true,
      maxSelections: question.maxSelections,
      options: filterOptions(question.options),
      prompt: question.prompt,
      recommendedOptionId: question.recommendedOptionId,
      submitImmediatelyOptionIds,
    }));
  }

  return [
    {
      allowFreeText: request.allowFreeText !== false,
      header: request.title,
      id: request.inputRequestId,
      isMultiSelect: request.isMultiSelect === true,
      maxSelections: request.maxSelections,
      options: filterOptions(request.options),
      prompt: request.prompt,
      recommendedOptionId: request.recommendedOptionId,
      submitImmediatelyOptionIds,
    },
  ];
}

export function isQuestionAnswered(
  question: NormalizedInputQuestion,
  draft: PendingInputDraftAnswer | undefined,
): boolean {
  const current = draft ?? EMPTY_DRAFT;
  if (question.allowFreeText && current.customAnswer.trim().length > 0) {
    return true;
  }
  return current.selectedOptionIds.length > 0;
}

export function derivePendingInputProgress(
  questions: readonly NormalizedInputQuestion[],
  answers: Readonly<Record<string, PendingInputDraftAnswer>>,
  requestedIndex: number,
): PendingInputProgress {
  const totalQuestions = questions.length;
  if (totalQuestions === 0) {
    return {
      activeIndex: 0,
      activeQuestion: null,
      canAdvance: false,
      customAnswer: '',
      isComplete: false,
      isFirstQuestion: true,
      isLastQuestion: true,
      selectedOptionIds: [],
      totalQuestions: 0,
    };
  }

  const activeIndex = Math.max(0, Math.min(requestedIndex, totalQuestions - 1));
  const activeQuestion = questions[activeIndex] ?? null;
  const activeDraft = activeQuestion
    ? (answers[activeQuestion.id] ?? EMPTY_DRAFT)
    : EMPTY_DRAFT;
  const isLastQuestion = activeIndex === totalQuestions - 1;
  const isComplete = questions.every((question) =>
    isQuestionAnswered(question, answers[question.id]),
  );
  const canAdvance = activeQuestion
    ? isLastQuestion
      ? isComplete
      : isQuestionAnswered(activeQuestion, activeDraft)
    : false;

  return {
    activeIndex,
    activeQuestion,
    canAdvance,
    customAnswer: activeDraft.customAnswer,
    isComplete,
    isFirstQuestion: activeIndex === 0,
    isLastQuestion,
    selectedOptionIds: activeDraft.selectedOptionIds,
    totalQuestions,
  };
}

export function resolveQuestionAnswer(
  question: NormalizedInputQuestion,
  draft: PendingInputDraftAnswer | undefined,
): { answer: string; optionIds?: string[] } | null {
  const current = draft ?? EMPTY_DRAFT;
  const customText = current.customAnswer.trim();
  if (question.allowFreeText && customText.length > 0) {
    return { answer: customText };
  }

  const selectedOptions = question.options.filter((option) =>
    current.selectedOptionIds.includes(option.id),
  );
  if (selectedOptions.length === 0) {
    return null;
  }

  return {
    answer: selectedOptions.map((option) => option.label).join(', '),
    optionIds: selectedOptions.map((option) => option.id),
  };
}

export function buildPendingInputSubmission(
  questions: readonly NormalizedInputQuestion[],
  answers: Readonly<Record<string, PendingInputDraftAnswer>>,
): { answer: string; optionIds?: string[] } | null {
  if (questions.length === 0) {
    return null;
  }

  if (questions.length === 1) {
    return resolveQuestionAnswer(questions[0], answers[questions[0].id]);
  }

  const lines: string[] = [];
  const collectedOptionIds: string[] = [];
  for (const question of questions) {
    const resolved = resolveQuestionAnswer(question, answers[question.id]);
    if (!resolved) {
      return null;
    }
    lines.push(`${question.header}: ${resolved.answer}`);
    if (resolved.optionIds) {
      collectedOptionIds.push(...resolved.optionIds);
    }
  }

  return {
    answer: lines.join('\n'),
    ...(collectedOptionIds.length > 0 ? { optionIds: collectedOptionIds } : {}),
  };
}

export function isMacPlatform(): boolean {
  if (typeof navigator === 'undefined') {
    return false;
  }
  return MAC_PLATFORM_PATTERN.test(navigator.platform ?? '');
}

export function isComposerShellElement(target: EventTarget | null): boolean {
  return (
    typeof Element !== 'undefined' &&
    target instanceof Element &&
    target.closest('[data-testid="agent-chat-input-shell"]') !== null
  );
}

function isEditableElement(target: EventTarget | null): boolean {
  if (typeof HTMLElement === 'undefined' || !(target instanceof HTMLElement)) {
    return false;
  }
  if (target.isContentEditable) {
    return true;
  }
  const tag = target.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
}

function isModalOrPopupTarget(target: EventTarget | null): boolean {
  return (
    typeof HTMLElement !== 'undefined' &&
    target instanceof HTMLElement &&
    target.closest(
      '[role="dialog"], [aria-modal="true"], [role="menu"], [role="combobox"], [role="listbox"]',
    ) !== null
  );
}

/**
 * Resolve 1-9 option shortcut digit:
 * - While composer editor is focused, require Option/Alt+digit (or Ctrl+digit on macOS)
 *   so bare digits keep typing normally.
 * - Outside editable controls and dialogs, bare digits 1-9 select options directly.
 */
export function resolveOptionShortcutDigit(
  event: KeyboardEvent,
  macPlatform = isMacPlatform(),
): number {
  if (event.defaultPrevented || event.metaKey || event.shiftKey) {
    return Number.NaN;
  }

  if (isComposerShellElement(event.target)) {
    const optionDigit = event.altKey && !event.ctrlKey;
    const controlDigit = event.ctrlKey && !event.altKey && macPlatform;
    if (!optionDigit && !controlDigit) {
      return Number.NaN;
    }
    if (optionDigit && macPlatform && PRINTABLE_ASCII_PATTERN.test(event.key)) {
      return Number.NaN;
    }
    const match = DIGIT_CODE_PATTERN.exec(event.code);
    return match ? Number(match[1]) : Number.NaN;
  }

  if (event.ctrlKey || event.altKey) {
    return Number.NaN;
  }
  if (isEditableElement(event.target) || isModalOrPopupTarget(event.target)) {
    return Number.NaN;
  }

  const parsed = Number.parseInt(event.key, 10);
  return parsed >= 1 && parsed <= 9 ? parsed : Number.NaN;
}

export function subscribeToComposerFocus(onChange: () => void): () => void {
  if (typeof document === 'undefined') {
    return () => undefined;
  }
  document.addEventListener('focusin', onChange);
  document.addEventListener('focusout', onChange);
  return () => {
    document.removeEventListener('focusin', onChange);
    document.removeEventListener('focusout', onChange);
  };
}

export function isComposerFocusedSnapshot(): boolean {
  if (typeof document === 'undefined') {
    return false;
  }
  return isComposerShellElement(document.activeElement);
}
