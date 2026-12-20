import type { ModelChoices } from '@genfeedai/contracts/constants';
import type { AgentThread as PrismaAgentThread } from '@genfeedai/prisma';

export type { AgentThread as PrismaAgentThread } from '@genfeedai/prisma';

/** Prisma thread row with object-shaped config for server consumers. */
export interface AgentRoomDocument extends Omit<PrismaAgentThread, 'config'> {
  config?: Record<string, unknown>;
  /** What was picked per content type, read from `config` for responses. */
  modelChoices?: ModelChoices;
  [key: string]: unknown;
}

export type AgentThread = AgentRoomDocument;
