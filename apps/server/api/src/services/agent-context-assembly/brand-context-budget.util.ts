import type {
  BrandContextBudgetPriority,
  BrandContextBudgetResult,
  BrandContextBudgetSectionReport,
  BrandContextContribution,
} from '@api/services/agent-context-assembly/interfaces/context-assembly.interface';
import {
  sanitizeAgentUntrustedInput,
  UNTRUSTED_USER_DATA_FRAMING,
} from '@api/services/agent-orchestrator/utils/agent-untrusted-content.util';
import { BrandedGenerationCompileError } from '@api/services/harness/branded-generation-compile.error';

const CR_LINE_ENDINGS_PATTERN = /\r\n?/g;

/**
 * Shared character budget for every brand-context contribution supplied to a
 * generation prompt. The budget is applied after all assemblers contribute so
 * no individual assembler can consume a separate 6,000-character allowance.
 */
export const BRAND_CONTEXT_CHARACTER_BUDGET = 6000;

/** Largest content budget a long-context model earns. */
const BRAND_CONTEXT_MAX_CHARACTER_BUDGET = 24000;
/** Share of a model's context window, in characters, brand context may use. */
const BRAND_CONTEXT_WINDOW_SHARE = 0.04;
const CHARACTERS_PER_TOKEN = 4;
/** Recent posts that survive any trimming, so a model can still avoid repeating them. */
const MIN_RECENT_POSTS_KEPT = 3;

/**
 * The content budget for a model that reads `contextWindowTokens` tokens: 4%
 * of its window in characters, never below the 6,000 every model gets and
 * never above 24,000. An unknown window keeps the floor.
 */
export function brandContextBudgetForModel(
  contextWindowTokens?: number | null,
): number {
  if (!contextWindowTokens || !Number.isFinite(contextWindowTokens)) {
    return BRAND_CONTEXT_CHARACTER_BUDGET;
  }
  const characters = Math.floor(
    contextWindowTokens * CHARACTERS_PER_TOKEN * BRAND_CONTEXT_WINDOW_SHARE,
  );
  return Math.min(
    BRAND_CONTEXT_MAX_CHARACTER_BUDGET,
    Math.max(BRAND_CONTEXT_CHARACTER_BUDGET, characters),
  );
}

/** Header of the saved-memory retrieval section (lowest budget priority). */
export const RETRIEVED_BRAND_MEMORY_HEADER = '## Retrieved Brand Memory';
/** Header of the authoritative BRAND_TRUTH Knowledge section. */
export const BRAND_KNOWLEDGE_HEADER = '## Brand Knowledge';
/** Header of the Knowledge coverage limitation; kept whole under budget pressure. */
export const KNOWLEDGE_COVERAGE_HEADER = '## Knowledge Coverage';

type BudgetSection = {
  body?: string;
  contribution?: BrandContextContribution;
  content: string;
  header: string;
  originalLength: number;
  priority: BrandContextBudgetPriority;
  /** Characters of `content` or `body` trimming never removes. */
  protectedLength?: number;
};

/** Length of the first `count` bullet lines of a recent-posts block, header excluded. */
function leadingPostsLength(text: string): number {
  const lines = text.split('\n');
  let kept = 0;
  let seen = 0;
  for (const line of lines) {
    kept += line.length + 1;
    if (line.trimStart().startsWith('- ') && ++seen === MIN_RECENT_POSTS_KEPT) {
      break;
    }
  }
  return Math.min(text.length, kept - 1);
}

/** Reduction order: lower ranks are trimmed first. */
const PRIORITY_RANK: Record<BrandContextBudgetPriority, number> = {
  rag: 0,
  recentPosts: 1,
  historicalPerformance: 2,
  brandKnowledge: 3,
  general: 4,
  customInstructions: 5,
  guardrails: 6,
  coverage: 7,
  brandVoice: 8,
};

const SECTION_HEADER_PATTERN = /^(?:##\s+.+|[A-Z][A-Z ]+:)$/;

function readTruncationPriority(header: string): BrandContextBudgetPriority {
  if (header === RETRIEVED_BRAND_MEMORY_HEADER) {
    return 'rag';
  }
  if (header === '## Recent Posts (avoid repetition)') {
    return 'recentPosts';
  }
  if (
    header === '## Historical Performance Context' ||
    header === '## Historical Anti-Patterns' ||
    header === '## Performance Insights'
  ) {
    return 'historicalPerformance';
  }
  if (header === BRAND_KNOWLEDGE_HEADER) {
    return 'brandKnowledge';
  }
  if (header === KNOWLEDGE_COVERAGE_HEADER) {
    return 'coverage';
  }
  if (header === '## Custom Instructions' || header === 'SYSTEM DIRECTIVES:') {
    return 'customInstructions';
  }
  if (header === '## Brand Guidelines' || header === 'GUARDRAILS:') {
    return 'guardrails';
  }
  if (
    header === '## Brand Voice' ||
    header === '## Voice Example' ||
    header === '## Reference Exemplars' ||
    header === 'STYLE DIRECTIVES:'
  ) {
    return 'brandVoice';
  }

  return 'general';
}

function splitContributionIntoSections(contribution: string): BudgetSection[] {
  const lines = contribution.trim().split('\n');
  const sections: BudgetSection[] = [];
  let currentLines: string[] = [];
  let currentHeader = '';
  let currentPriority: BrandContextBudgetPriority = 'general';

  const flush = (): void => {
    const content = currentLines.join('\n').trim();
    if (content) {
      sections.push({
        content,
        header: currentHeader || (content.split('\n', 1)[0] ?? '').trim(),
        originalLength: content.length,
        priority: currentPriority,
        ...(currentPriority === 'recentPosts'
          ? { protectedLength: leadingPostsLength(content) }
          : {}),
      });
    }
    currentLines = [];
  };

  for (const line of lines) {
    const trimmedLine = line.trim();
    if (SECTION_HEADER_PATTERN.test(trimmedLine)) {
      flush();
      currentHeader = trimmedLine;
      currentPriority = readTruncationPriority(trimmedLine);
    }
    currentLines.push(line);
  }
  flush();

  return sections;
}

function renderContribution(
  contribution: BrandContextContribution,
  body: string,
): string {
  if (!body) return '';
  const content = contribution.untrusted
    ? `${UNTRUSTED_USER_DATA_FRAMING}\n${body
        .split('\n')
        .map((line) => `> ${line}`)
        .join('\n')}`
    : body;
  return [contribution.header, contribution.instructions, content]
    .filter(Boolean)
    .join('\n');
}

function structuredSection(
  contribution: BrandContextContribution,
): BudgetSection {
  const body = contribution.untrusted
    ? sanitizeAgentUntrustedInput(
        contribution.content,
        Number.POSITIVE_INFINITY,
      ).replace(CR_LINE_ENDINGS_PATTERN, '\n')
    : contribution.content;
  const content = renderContribution(contribution, body);
  return {
    body,
    contribution,
    content,
    header: contribution.header,
    originalLength: content.length,
    priority: readTruncationPriority(contribution.header),
    ...(readTruncationPriority(contribution.header) === 'recentPosts'
      ? { protectedLength: leadingPostsLength(body) }
      : {}),
  };
}

function renderSections(sections: BudgetSection[]): string {
  return sections
    .map((section) => section.content)
    .filter(Boolean)
    .join('\n\n');
}

function toSectionReports(
  sections: BudgetSection[],
): BrandContextBudgetSectionReport[] {
  return sections.map((section) => {
    const renderedLength = section.content.length;
    return {
      header: section.header,
      originalLength: section.originalLength,
      priority: section.priority,
      renderedLength,
      status:
        renderedLength === 0
          ? 'dropped'
          : renderedLength < section.originalLength
            ? 'trimmed'
            : 'kept',
    };
  });
}

/**
 * Fits assembled brand context to one budget and reports what happened to
 * every section. Sections are reduced in this deterministic order: retrieved
 * brand memory, recent posts, historical performance, brand Knowledge,
 * general context, custom instructions, guardrails, then brand voice. Within
 * the same priority, later sections are reduced first so contribution order
 * is stable.
 */
export function fitBrandContextToBudgetWithReport(
  contributions: ReadonlyArray<
    string | BrandContextContribution | null | undefined
  >,
  maxLength = BRAND_CONTEXT_CHARACTER_BUDGET,
): BrandContextBudgetResult {
  const sections = contributions.flatMap((contribution) =>
    !contribution
      ? []
      : typeof contribution === 'string'
        ? splitContributionIntoSections(contribution)
        : [structuredSection(contribution)],
  );
  const untrimmed = renderSections(sections);

  if (!Number.isFinite(maxLength)) {
    return {
      isTrimmed: false,
      maxLength: null,
      sections: toSectionReports(sections),
      text: untrimmed,
      untrimmedLength: untrimmed.length,
    };
  }

  const normalizedMaxLength = Math.max(0, Math.floor(maxLength));
  const finish = (text: string): BrandContextBudgetResult => ({
    isTrimmed: text.length < untrimmed.length,
    maxLength: normalizedMaxLength,
    sections: toSectionReports(sections),
    text,
    untrimmedLength: untrimmed.length,
  });

  let rendered = untrimmed;
  if (rendered.length <= normalizedMaxLength) {
    return finish(rendered);
  }

  const priorities = Array.from(
    new Set(sections.map((section) => section.priority)),
  ).sort((left, right) => PRIORITY_RANK[left] - PRIORITY_RANK[right]);

  for (const priority of priorities) {
    for (let index = sections.length - 1; index >= 0; index--) {
      const section = sections[index];
      if (section.priority !== priority) {
        continue;
      }

      const overflow = rendered.length - normalizedMaxLength;
      if (overflow <= 0) {
        return finish(rendered);
      }

      if (section.contribution?.isAtomic) {
        section.body = '';
        section.content = '';
      } else if (section.contribution && section.body) {
        // Binary search the body only; the immutable frame is all-or-nothing.
        const target = Math.max(0, section.content.length - overflow);
        let low = Math.min(section.protectedLength ?? 0, section.body.length);
        let high = section.body.length;
        while (low < high) {
          const middle = Math.ceil((low + high) / 2);
          if (
            renderContribution(
              section.contribution,
              section.body.slice(0, middle),
            ).length <= target
          )
            low = middle;
          else high = middle - 1;
        }
        section.body = section.body.slice(0, low);
        section.content = renderContribution(
          section.contribution,
          section.body,
        );
      } else {
        section.content = section.content
          .slice(
            0,
            Math.max(
              section.protectedLength ?? 0,
              section.content.length - overflow,
            ),
          )
          .trimEnd();
      }
      rendered = renderSections(sections);
    }
  }

  return finish(rendered);
}

/** Text-only form of {@link fitBrandContextToBudgetWithReport}. */
export function fitBrandContextToBudget(
  contributions: ReadonlyArray<
    string | BrandContextContribution | null | undefined
  >,
  maxLength = BRAND_CONTEXT_CHARACTER_BUDGET,
): string {
  return fitBrandContextToBudgetWithReport(contributions, maxLength).text;
}

/** Characters the required sections take once rendered, before any budget is applied. */
export function measureRequiredBrandContext(
  requiredContributions: readonly BrandContextContribution[],
): number {
  return requiredContributions
    .map((contribution) =>
      renderContribution(contribution, contribution.content),
    )
    .filter(Boolean)
    .join('\n\n').length;
}

/** Protects required sections in full; only optional sections enter the reducer. */
export function fitRequiredBrandContextToBudgetWithReport(
  requiredContributions: readonly BrandContextContribution[],
  optionalContributions: readonly BrandContextContribution[],
  maxLength = BRAND_CONTEXT_CHARACTER_BUDGET,
): BrandContextBudgetResult {
  if (
    !Number.isInteger(maxLength) ||
    maxLength < 0 ||
    maxLength > BRAND_CONTEXT_CHARACTER_BUDGET
  ) {
    throw new RangeError('Invalid required brand context budget');
  }
  const requiredCharacters = measureRequiredBrandContext(requiredContributions);
  for (const contribution of requiredContributions) {
    if (
      contribution.untrusted &&
      sanitizeAgentUntrustedInput(contribution.content, Infinity).replace(
        CR_LINE_ENDINGS_PATTERN,
        '\n',
      ) !== contribution.content
    ) {
      throw new BrandedGenerationCompileError(
        'required_context_altered',
        requiredCharacters,
        maxLength,
      );
    }
  }
  if (requiredCharacters > maxLength) {
    throw new BrandedGenerationCompileError(
      'context_budget_exceeded',
      requiredCharacters,
      maxLength,
    );
  }
  const requiredSections = requiredContributions.map(structuredSection);
  const requiredText = renderSections(requiredSections);
  const remaining = Math.max(
    0,
    maxLength - requiredCharacters - (requiredText ? 2 : 0),
  );
  const optional = fitBrandContextToBudgetWithReport(
    optionalContributions,
    remaining,
  );
  const text = [requiredText, optional.text].filter(Boolean).join('\n\n');
  const untrimmedLength =
    requiredCharacters +
    optional.untrimmedLength +
    (requiredText && optional.untrimmedLength ? 2 : 0);
  return {
    text,
    maxLength,
    untrimmedLength,
    isTrimmed: text.length < untrimmedLength,
    sections: [
      ...toSectionReports(requiredSections).map((section) => ({
        ...section,
        status: 'kept' as const,
      })),
      ...optional.sections,
    ],
  };
}
