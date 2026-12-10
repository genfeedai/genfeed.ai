import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { createConcurrencyLimit } from '@api/shared/utils/create-concurrency-limit.util';
import type {
  BrandInterviewAnswerValue,
  IBrandInterviewQuestion,
} from '@genfeedai/contracts/interfaces';
import type { BrandInterview } from '@genfeedai/prisma';
import { BadRequestException, ConflictException } from '@nestjs/common';
import {
  CATALOG_BY_FIELD_KEY,
  resolveInterviewFieldKeys,
} from '../constants/brand-interview-question-catalog.constant';

// A holder keeps one connection while canonical brand writes use another.
const interviewAnswerLockHolders = createConcurrencyLimit(2);

const ANSWER_SEPARATOR_PATTERN = /[\n,]+/;

export function normalizeInterviewAnswer(
  raw: string,
  question: IBrandInterviewQuestion,
): string | string[] {
  if (question.answerType === 'list') {
    const items = raw
      .split(ANSWER_SEPARATOR_PATTERN)
      .map((s) => s.trim())
      .filter((s) => s.length > 0);
    if (items.length === 0) {
      throw new BadRequestException('Answer must contain at least one item.');
    }
    return items;
  }

  if (question.answerType === 'enum') {
    const trimmed = raw.trim();
    if (!question.enumOptions?.includes(trimmed)) {
      throw new BadRequestException(
        `Invalid option "${trimmed}". Valid options: ${question.enumOptions?.join(', ')}.`,
      );
    }
    return trimmed;
  }

  // text
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    throw new BadRequestException('Answer cannot be empty.');
  }
  return trimmed;
}

export function readInterviewAnswers(
  session: BrandInterview,
): Record<string, BrandInterviewAnswerValue> {
  const raw = (session.answeredFields as Record<string, unknown>) ?? {};
  const out: Record<string, BrandInterviewAnswerValue> = {};

  for (const [key, value] of Object.entries(raw)) {
    if (typeof value === 'string') {
      out[key] = value;
      continue;
    }
    if (
      Array.isArray(value) &&
      value.every((item) => typeof item === 'string')
    ) {
      out[key] = value;
    }
  }

  return out;
}

export function withInterviewAnswerLock<T>(
  prisma: PrismaService,
  organizationId: string,
  interviewId: string,
  save: () => Promise<T>,
): Promise<T> {
  return interviewAnswerLockHolders(() =>
    prisma.$transaction(
      async (transaction) => {
        const key = JSON.stringify([
          'brand-interview-answer',
          organizationId,
          interviewId,
        ]);
        // sql-risk-audit: ignore raw-sql-review -- Takes a transaction-scoped advisory lock keyed by organization and interview; no table, tenant data or index is read.
        const [lock] = await transaction.$queryRaw<
          { isLocked: boolean }[]
        >`SELECT pg_try_advisory_xact_lock(hashtextextended(${key}, 0)) AS "isLocked"`;
        if (!lock?.isLocked)
          throw new ConflictException(
            'Another interview answer is being saved. Please try again.',
          );
        return save();
      },
      { timeout: 15000 },
    ),
  );
}

export function resolveInterviewAnswerQuestion(
  session: BrandInterview,
  fieldKeyOverride: string | undefined,
  isOnboarding: boolean,
): IBrandInterviewQuestion {
  const answeredFields = readInterviewAnswers(session);
  const requestedKey = fieldKeyOverride?.trim() || session.currentFieldKey;
  if (!requestedKey) {
    throw new BadRequestException(
      'No current question — this interview is already complete or has no remaining gaps.',
    );
  }

  const isCurrent = requestedKey === session.currentFieldKey;
  const isPastAnswer = Object.hasOwn(answeredFields, requestedKey);
  const isInSessionScope = resolveInterviewFieldKeys(
    session.isExpertPositioning,
  ).includes(requestedKey);

  if (!isCurrent && !isPastAnswer && !(isOnboarding && isInSessionScope)) {
    throw new BadRequestException(
      'You can only answer an in-scope interview question or re-save a previously answered step.',
    );
  }

  const question = CATALOG_BY_FIELD_KEY[requestedKey];
  if (!question) {
    throw new BadRequestException(`Unknown field key: ${requestedKey}`);
  }

  return question;
}
