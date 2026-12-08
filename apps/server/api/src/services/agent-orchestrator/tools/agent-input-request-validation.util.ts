import { isImageApprovalQuestion } from '@api/services/agent-orchestrator/tools/agent-image-approval-question';
import type {
  AgentInputRequestOption,
  AgentInputRequestQuestion,
} from '@genfeedai/contracts/interfaces/ai/agent-input-request.interface';
import { BadRequestException } from '@nestjs/common';

export const MAX_INPUT_REQUEST_OPTIONS = 9;
export const MAX_INPUT_REQUEST_QUESTIONS = 5;

export interface ValidatedRequestInputPayload {
  allowFreeText: boolean;
  dismissible?: boolean;
  inputRequestId: string;
  isMultiSelect: boolean;
  maxSelections?: number;
  options: AgentInputRequestOption[];
  prompt: string;
  questions?: AgentInputRequestQuestion[];
  recommendedOptionId?: string;
  title: string;
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function requiredString(value: unknown, label: string): string {
  if (typeof value !== 'string' || !value.trim()) {
    throw new BadRequestException(`Provide a non-empty ${label}.`);
  }
  return value.trim();
}

function parseOptions(raw: unknown): AgentInputRequestOption[] {
  const options = Array.isArray(raw)
    ? raw.map((value) => {
        const option = asRecord(value);
        return {
          id: requiredString(option.id, 'option id'),
          label: requiredString(option.label, 'option label'),
          ...(typeof option.description === 'string'
            ? { description: option.description }
            : {}),
        };
      })
    : [];

  if (
    options.length === 0 ||
    options.length > MAX_INPUT_REQUEST_OPTIONS ||
    new Set(options.map((option) => option.id)).size !== options.length
  ) {
    throw new BadRequestException(
      'Use one to nine uniquely identified choices.',
    );
  }
  return options;
}

function assertNotImageApprovalQuestion(
  texts: readonly unknown[],
  options: readonly AgentInputRequestOption[],
): void {
  const question = texts
    .filter((text): text is string => typeof text === 'string')
    .join(' ');
  if (isImageApprovalQuestion(question, options)) {
    throw new BadRequestException(
      'Use generate with type image and the requested brief to obtain the priced approval card. request_input can collect missing brief details.',
    );
  }
}

function validateQuestionFields(
  source: Record<string, unknown>,
  options: readonly AgentInputRequestOption[],
  defaultAllowFreeText: boolean,
): {
  allowFreeText: boolean;
  isMultiSelect: boolean;
  maxSelections?: number;
  recommendedOptionId?: string;
} {
  const recommendedOptionId =
    typeof source.recommendedOptionId === 'string'
      ? source.recommendedOptionId
      : undefined;
  if (
    recommendedOptionId &&
    !options.some((option) => option.id === recommendedOptionId)
  ) {
    throw new BadRequestException(
      'The recommendation must be one of the choices.',
    );
  }

  for (const key of ['allowFreeText', 'isMultiSelect']) {
    if (source[key] !== undefined && typeof source[key] !== 'boolean') {
      throw new BadRequestException(`${key} must be a boolean.`);
    }
  }

  const isMultiSelect = source.isMultiSelect === true;
  const maxSelections = source.maxSelections;
  if (
    maxSelections !== undefined &&
    (typeof maxSelections !== 'number' ||
      !Number.isInteger(maxSelections) ||
      maxSelections < 1 ||
      maxSelections > options.length ||
      !isMultiSelect)
  ) {
    throw new BadRequestException(
      'Use a valid selection limit for a multi-select question.',
    );
  }

  const allowFreeText =
    source.allowFreeText === undefined
      ? defaultAllowFreeText
      : source.allowFreeText === true;

  return {
    allowFreeText,
    isMultiSelect,
    ...(typeof maxSelections === 'number' ? { maxSelections } : {}),
    ...(recommendedOptionId ? { recommendedOptionId } : {}),
  };
}

function parseQuestions(
  raw: unknown,
  defaultAllowFreeText: boolean,
): AgentInputRequestQuestion[] {
  if (
    !Array.isArray(raw) ||
    raw.length === 0 ||
    raw.length > MAX_INPUT_REQUEST_QUESTIONS
  ) {
    throw new BadRequestException(
      'Use one to five uniquely identified questions.',
    );
  }

  const questions = raw.map((entry): AgentInputRequestQuestion => {
    const item = asRecord(entry);
    const id = requiredString(item.id, 'question id');
    const prompt = requiredString(item.prompt, 'question prompt');
    const header =
      typeof item.header === 'string' && item.header.trim()
        ? item.header.trim()
        : undefined;
    const title =
      typeof item.title === 'string' && item.title.trim()
        ? item.title.trim()
        : undefined;
    const options = parseOptions(item.options);
    assertNotImageApprovalQuestion([header, title, prompt], options);
    const validated = validateQuestionFields(
      item,
      options,
      defaultAllowFreeText,
    );

    return {
      allowFreeText: validated.allowFreeText,
      ...(header ? { header } : {}),
      id,
      isMultiSelect: validated.isMultiSelect,
      ...(validated.maxSelections !== undefined
        ? { maxSelections: validated.maxSelections }
        : {}),
      options,
      prompt,
      ...(validated.recommendedOptionId
        ? { recommendedOptionId: validated.recommendedOptionId }
        : {}),
      ...(title ? { title } : {}),
    };
  });

  if (
    new Set(questions.map((question) => question.id)).size !== questions.length
  ) {
    throw new BadRequestException(
      'Use one to five uniquely identified questions.',
    );
  }

  return questions;
}

export function validateRequestInputParams(
  params: Record<string, unknown>,
): ValidatedRequestInputPayload {
  if (
    params.dismissible !== undefined &&
    typeof params.dismissible !== 'boolean'
  ) {
    throw new BadRequestException('dismissible must be a boolean.');
  }
  if (
    params.allowFreeText !== undefined &&
    typeof params.allowFreeText !== 'boolean'
  ) {
    throw new BadRequestException('allowFreeText must be a boolean.');
  }

  const inputRequestId = requiredString(params.requestId, 'requestId');
  const title = requiredString(params.title, 'title');
  const defaultAllowFreeText = params.allowFreeText !== false;
  const dismissible =
    params.dismissible === undefined ? undefined : params.dismissible;

  if (params.questions !== undefined) {
    const questions = parseQuestions(params.questions, defaultAllowFreeText);
    const first = questions[0];
    const topPrompt =
      typeof params.prompt === 'string' && params.prompt.trim()
        ? params.prompt.trim()
        : first.prompt;

    return {
      allowFreeText: questions.some(
        (question) => question.allowFreeText !== false,
      ),
      ...(dismissible !== undefined ? { dismissible } : {}),
      inputRequestId,
      isMultiSelect: first.isMultiSelect === true,
      ...(first.maxSelections !== undefined
        ? { maxSelections: first.maxSelections }
        : {}),
      options: first.options ?? [],
      prompt: topPrompt,
      questions,
      ...(first.recommendedOptionId
        ? { recommendedOptionId: first.recommendedOptionId }
        : {}),
      title,
    };
  }

  const options = parseOptions(params.options);
  assertNotImageApprovalQuestion([title, params.prompt], options);
  const validated = validateQuestionFields(
    params,
    options,
    defaultAllowFreeText,
  );
  const prompt = requiredString(params.prompt, 'prompt');

  return {
    allowFreeText: validated.allowFreeText,
    ...(dismissible !== undefined ? { dismissible } : {}),
    inputRequestId,
    isMultiSelect: validated.isMultiSelect,
    ...(validated.maxSelections !== undefined
      ? { maxSelections: validated.maxSelections }
      : {}),
    options,
    prompt,
    ...(validated.recommendedOptionId
      ? { recommendedOptionId: validated.recommendedOptionId }
      : {}),
    title,
  };
}
