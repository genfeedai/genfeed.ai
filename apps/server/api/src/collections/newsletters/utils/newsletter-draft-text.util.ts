import type { GenerateNewsletterDraftDto } from '@api/collections/newsletters/dto/generate-newsletter-draft.dto';

const JSON_ARRAY_PATTERN = /\[[\s\S]*\]/;
const LEADING_HEADING_MARKER_PATTERN = /^#\s*/;

/** The parts of a past newsletter that a prompt may quote. */
export type NewsletterContextSnapshot = {
  content: string | null;
  id: string;
  label: string;
  summary: string | null;
  topic: string | null;
};

/** Parses the first JSON array in an LLM reply, or [] when it is not an array. */
export function parseJsonArray<T>(value: string): T[] {
  const match = value.match(JSON_ARRAY_PATTERN);
  const json = match?.[0] ?? value;
  const parsed = JSON.parse(json) as unknown;
  return Array.isArray(parsed) ? (parsed as T[]) : [];
}

/** Uses the draft's first line (without a leading `#`) as its title. */
export function resolveDraftTitle(topic: string, draftContent: string): string {
  const firstLine = draftContent
    .split('\n')[0]
    ?.replace(LEADING_HEADING_MARKER_PATTERN, '')
    .trim();
  return firstLine || topic;
}

/** Builds the user prompt for a newsletter draft from the brief and its sources. */
export function buildDraftPrompt(
  dto: GenerateNewsletterDraftDto,
  harnessBrief: string,
  contextNewsletters: NewsletterContextSnapshot[],
): string {
  const sourceRefs = dto.sourceRefs ?? [];
  return [
    harnessBrief,
    `Topic: ${dto.topic}`,
    dto.angle ? `Angle: ${dto.angle}` : '',
    dto.instructions ? `Instructions: ${dto.instructions}` : '',
    contextNewsletters.length
      ? `Recent newsletter context:\n${contextNewsletters
          .map(
            (item, index) =>
              `Issue ${index + 1} - ${item.label}\nTopic: ${item.topic ?? ''}\nSummary: ${item.summary ?? ''}\nContent excerpt: ${(item.content ?? '').slice(0, 800)}`,
          )
          .join('\n\n')}`
      : '',
    sourceRefs.length
      ? `Current source references:\n${sourceRefs
          .map(
            (source) =>
              `- [${source.sourceType}] ${source.label}${source.url ? ` (${source.url})` : ''}${source.note ? `: ${source.note}` : ''}`,
          )
          .join('\n')}`
      : '',
    'Output markdown with a strong title, short intro, 3 to 5 sections, and a closing CTA.',
    'Avoid repeating the same framing from recent newsletters.',
  ]
    .filter(Boolean)
    .join('\n\n');
}

/** Uses the first non-heading line of the content as its summary. */
export function extractSummary(content: string): string {
  const paragraphs = content
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('#'));

  return paragraphs[0]?.slice(0, 500) ?? '';
}
