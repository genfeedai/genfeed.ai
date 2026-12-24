import { isPrismaUniqueConstraintError } from '@api/collections/shared/slug-allocation.util';
import { retryAbortedTransaction } from '@api/collections/workflows/utils/serializable-retry.util';
import {
  assertWorkflowAdmissionRequestMatch,
  captureWorkflowGenerationAdmissionSource,
  type WorkflowGenerationAdmissionCaptureInput,
} from '@api/collections/workflows/utils/workflow-generation-admission-capture.util';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { type Prisma, toPrismaJson } from '@genfeedai/prisma';
import { traced } from '@libs/tracing/traced';
import { ConflictException } from '@nestjs/common';

/**
 * A key stays taken after its run is deleted, so a repeated create is refused:
 * the deleted run is not a result, and a new one would repeat finished work.
 */
export function assertKeyedRunNotDeleted(
  run: { isDeleted: boolean } | null,
): void {
  if (run?.isDeleted) {
    throw new ConflictException(
      'The workflow run created with this idempotency key was deleted. Use a new key to start another run.',
    );
  }
}

/**
 * Persist a new execution with frozen admission evidence. Extracted from
 * WorkflowExecutionsService to stay under the runtime-complexity file-size
 * guard.
 */
export async function persistCreatedWorkflowExecutionWithAdmission(
  prisma: PrismaService,
  input: {
    admission: WorkflowGenerationAdmissionCaptureInput;
    data: Prisma.WorkflowExecutionUncheckedCreateInput;
    idempotencyKey?: string | null;
    organizationId: string;
  },
) {
  const persist = async (tx: Prisma.TransactionClient) => {
    if (input.idempotencyKey) {
      const existing = await tx.workflowExecution.findFirst({
        where: {
          idempotencyKey: input.idempotencyKey,
          isDeleted: false,
          organizationId: input.organizationId,
        },
      });
      if (existing) {
        assertWorkflowAdmissionRequestMatch(
          existing.generationAdmissionSource,
          input.admission,
        );
        return existing;
      }
      assertKeyedRunNotDeleted(
        await tx.workflowExecution.findFirst({
          select: { isDeleted: true },
          where: {
            idempotencyKey: input.idempotencyKey,
            isDeleted: true,
            organizationId: input.organizationId,
          },
        }),
      );
    }
    const source = await captureWorkflowGenerationAdmissionSource(
      tx,
      input.admission,
    );
    return tx.workflowExecution.create({
      data: {
        ...input.data,
        ...(source ? { generationAdmissionSource: toPrismaJson(source) } : {}),
      },
    });
  };

  // Capturing the pinned version and inserting its execution can exceed
  // Prisma's five-second default. Keep the same budget as workflow funding.
  // PostgreSQL can report a lost race for the key as a unique violation
  // instead of a serialization failure, so that gets its second pass too.
  return retryLostKeyedInsert(() =>
    retryAbortedTransaction(() =>
      prisma.$transaction(persist, {
        isolationLevel: 'Serializable',
        timeout: 30_000,
      }),
    ),
  );
}

/**
 * Runs a keyed create again when it lost the insert to another create.
 *
 * A keyed create is a read and then an insert, so two creates of one key can
 * both insert. The loser's second pass reads the
 * winner's row; a violation of any other constraint fails again and surfaces.
 */
export const retryLostKeyedInsert = traced(
  'retryLostKeyedInsert',
  async <T>(create: () => Promise<T>): Promise<T> => {
    try {
      return await create();
    } catch (error: unknown) {
      if (!isPrismaUniqueConstraintError(error)) throw error;
      return create();
    }
  },
);
