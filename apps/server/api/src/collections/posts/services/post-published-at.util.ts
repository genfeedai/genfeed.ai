import { TargetExecutionState } from '@genfeedai/contracts';

/**
 * A row that is published always carries `publishedAt`. A thread child or
 * first comment is marked published with only its `publicationDate`, so the
 * list, calendar and analytics windows that order by `publishedAt` dropped it.
 * The first write takes the publication date; a row that already has a
 * `publishedAt` keeps it.
 */
export function withPublishedAtFromPublicationDate<
  T extends {
    publicationDate?: Date;
    publishedAt?: Date;
    targetExecutionState?: TargetExecutionState | string;
  },
>(dto: T): T {
  if (
    dto.targetExecutionState === TargetExecutionState.PUBLISHED &&
    dto.publishedAt === undefined &&
    dto.publicationDate instanceof Date
  ) {
    return { ...dto, publishedAt: dto.publicationDate };
  }
  return dto;
}
