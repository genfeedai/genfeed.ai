import { BadRequestException } from '@nestjs/common';
import { z } from 'zod';

const nodeSchema = z
  .object({
    data: z
      .object({ label: z.string().default('') })
      .passthrough()
      .default({ label: '' }),
    id: z.string().min(1),
    position: z.object({ x: z.number(), y: z.number() }),
    type: z.string().min(1),
  })
  .passthrough();

const edgeSchema = z
  .object({
    id: z.string().min(1),
    source: z.string().min(1),
    sourceHandle: z.string().optional(),
    target: z.string().min(1),
    targetHandle: z.string().optional(),
  })
  .passthrough();

const inputVariableSchema = z
  .object({
    defaultValue: z.unknown().optional(),
    description: z.string().optional(),
    key: z.string().min(1),
    label: z.string(),
    required: z.boolean().optional(),
    type: z.string().min(1),
  })
  .passthrough();

/**
 * What a workflow listing carries in its download data. The graph and the
 * input variables are what an agent needs to run the installed copy.
 * `key` is set on catalog workflows: the install then reads the pinned catalog
 * definition by that key instead of trusting the listing's copy.
 */
export const workflowListingPayloadSchema = z.object({
  category: z.string().optional(),
  description: z.string().optional(),
  edges: z.array(edgeSchema).default([]),
  icon: z.string().optional(),
  inputVariables: z.array(inputVariableSchema).default([]),
  key: z.string().optional(),
  name: z.string().optional(),
  nodes: z.array(nodeSchema).default([]),
});

export type WorkflowListingPayload = z.infer<
  typeof workflowListingPayloadSchema
>;

/** The typed payload of a workflow listing, or a 400 when the listing is malformed. */
export function readWorkflowListingPayload(
  downloadData: Record<string, unknown>,
): WorkflowListingPayload {
  const parsed = workflowListingPayloadSchema.safeParse(downloadData);
  if (!parsed.success) {
    throw new BadRequestException(
      'This workflow listing is malformed and cannot be installed.',
    );
  }
  return parsed.data;
}
