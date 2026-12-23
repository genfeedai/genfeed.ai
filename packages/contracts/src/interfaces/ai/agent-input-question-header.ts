import type { AgentInputRequestQuestion } from './agent-input-request.interface';

/**
 * The name a batched question goes by. The client shows it and writes each
 * answer as `<header>: <answer>`; the server reads the answers back by it.
 */
export function resolveInputQuestionHeader(
  question: Pick<AgentInputRequestQuestion, 'header' | 'title'>,
  index: number,
): string {
  return (
    question.header?.trim() || question.title?.trim() || `Question ${index + 1}`
  );
}
