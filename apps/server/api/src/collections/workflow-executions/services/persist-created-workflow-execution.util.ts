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
  return retryAbortedTransaction(() =>
    prisma.$transaction(persist, {
      isolationLevel: 'Serializable',
      timeout: 30_000,
    }),
  );
}

/**
 * The one execution an idempotency key names, without admission evidence.
 *
 * An upsert with nothing to update is a read and then an insert, so two
 * creates of one key can both insert. The loser's second pass reads the
 * winner's row; a violation of any other constraint fails again and surfaces.
 */
export const upsertKeyedWorkflowExecution = traced(
  'upsertKeyedWorkflowExecution',
  async (
    prisma: PrismaService,
    input: {
      data: Prisma.WorkflowExecutionUncheckedCreateInput;
      idempotencyKey: string;
      organizationId: string;
    },
  ) => {
    const upsert = () =>
      prisma.workflowExecution.upsert({
        create: input.data,
        update: {},
        where: {
          organizationId_idempotencyKey: {
            idempotencyKey: input.idempotencyKey,
            organizationId: input.organizationId,
          },
        },
      });
    try {
      return await upsert();
    } catch (error: unknown) {
      if (!isPrismaUniqueConstraintError(error)) throw error;
      return upsert();
    }
  },
);
