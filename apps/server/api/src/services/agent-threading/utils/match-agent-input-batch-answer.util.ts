import type {
  AgentInputRequestOption,
  AgentInputRequestQuestion,
} from '@genfeedai/contracts/interfaces/ai/agent-input-request.interface';

/**
 * The name the client puts before a question's answer. Keep it the same as the
 * header in `normalizeInputRequestQuestions` (packages/agent).
 */
function resolveInputQuestionHeader(
  question: AgentInputRequestQuestion,
  index: number,
): string {
  return (
    question.header?.trim() || question.title?.trim() || `Question ${index + 1}`
  );
}

/** The labels the picked keys stand for, or null when a key is not on offer. */
function joinOptionLabels(
  options: readonly AgentInputRequestOption[],
  optionIds: readonly string[],
): string | null {
  if (new Set(optionIds).size !== optionIds.length) return null;
  const labels = optionIds.map(
    (id) => options.find((option) => option.id === id)?.label,
  );
  return labels.includes(undefined) ? null : labels.join(', ');
}

/**
 * Whether a batched answer fits its questions. The client sends one
 * `<header>: <answer>` line per question, in order, and one flat list of the
 * picked option keys, also in question order. Keys are unique only within a
 * question, so each question takes its own keys off the front of the list.
 */
export function matchesAgentInputBatchAnswer(
  questions: readonly AgentInputRequestQuestion[],
  answer: string,
  optionIds: readonly string[] | undefined,
): boolean {
  let remainingAnswer = answer;
  let remainingIds = optionIds ?? [];

  for (const [index, question] of questions.entries()) {
    const prefix = `${resolveInputQuestionHeader(question, index)}: `;
    if (!remainingAnswer.startsWith(prefix)) return false;
    const body = remainingAnswer.slice(prefix.length);
    const next = questions[index + 1];
    const separator = next
      ? `\n${resolveInputQuestionHeader(next, index + 1)}: `
      : null;
    const isWholeLine = (text: string): boolean =>
      separator ? body.startsWith(`${text}${separator}`) : body === text;

    const options = question.options ?? [];
    const limit = question.isMultiSelect
      ? (question.maxSelections ?? options.length)
      : 1;
    let line: string | null = null;
    for (
      let count = Math.min(limit, remainingIds.length);
      count > 0 && line === null;
      count -= 1
    ) {
      const labels = joinOptionLabels(options, remainingIds.slice(0, count));
      if (labels !== null && isWholeLine(labels)) {
        line = labels;
        remainingIds = remainingIds.slice(count);
      }
    }

    if (line === null) {
      const end = separator ? body.indexOf(separator) : body.length;
      if (end === -1) return false;
      line = body.slice(0, end);
      const isOffered =
        optionIds === undefined &&
        options.some((option) => option.id === line || option.label === line);
      if (!line.trim() || (question.allowFreeText === false && !isOffered))
        return false;
    }

    remainingAnswer = separator ? body.slice(line.length + 1) : '';
  }

  return remainingIds.length === 0;
}
