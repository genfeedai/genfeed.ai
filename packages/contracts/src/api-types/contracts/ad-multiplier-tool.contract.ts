import { z } from 'zod';
import {
  adMultiplierSelectionSchema,
  keepAdMultiplierVersionSchema,
  listAdMultiplierRunsSchema,
  retryAdMultiplierVersionSchema,
  startAdMultiplierSchema,
} from './ad-multiplier-run.contract';

/**
 * The ad multiplier tools (#7928), shared by the MCP server and the in-app
 * agent: one free tool for quotes, progress and picks, and one that spends the
 * credits of an accepted quote. Nothing here posts or touches an ad account.
 */
const idSchema = z.string().trim().min(1).max(255);
const scope = { brandId: idSchema };
const version = { ...scope, runId: idSchema, versionId: idSchema };

export const adVersionsToolSchema = z.discriminatedUnion('action', [
  z
    .object({
      ...scope,
      action: z.literal('quote'),
      selection: adMultiplierSelectionSchema,
    })
    .strict(),
  listAdMultiplierRunsSchema
    .extend({ ...scope, action: z.literal('list') })
    .strict(),
  z.object({ ...scope, action: z.literal('get'), runId: idSchema }).strict(),
  keepAdMultiplierVersionSchema
    .extend({ ...version, action: z.literal('keep') })
    .strict(),
]);

export const startAdVersionsToolSchema = z.discriminatedUnion('action', [
  startAdMultiplierSchema
    .extend({ ...scope, action: z.literal('start') })
    .strict(),
  retryAdMultiplierVersionSchema
    .extend({ ...version, action: z.literal('retry') })
    .strict(),
]);

export type AdVersionsToolInput = z.infer<typeof adVersionsToolSchema>;
export type StartAdVersionsToolInput = z.infer<
  typeof startAdVersionsToolSchema
>;
