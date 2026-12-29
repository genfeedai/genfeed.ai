import {
  type ModelChoices,
  readModelChoices,
} from '@genfeedai/contracts/constants';
import type { Prisma } from '@genfeedai/prisma';
import { readRecordOrNull } from '@genfeedai/utils/data/extract.util';

/** Key inside `AgentThread.config` that stores what was picked per type. */
export const AGENT_THREAD_MODEL_CHOICES_CONFIG_KEY = 'modelChoices';

/** The `config` a conversation starts with, when it starts with picks. */
export function buildModelChoicesConfig(
  modelChoices: ModelChoices | undefined,
): { config?: Prisma.InputJsonObject } {
  if (!modelChoices) {
    return {};
  }
  const picks: Prisma.InputJsonObject = Object.fromEntries(
    Object.entries(modelChoices).map(([type, pick]) => [type, { ...pick }]),
  );
  return { config: { [AGENT_THREAD_MODEL_CHOICES_CONFIG_KEY]: picks } };
}

/** What this conversation makes each type with. A type left out is on Auto. */
export function readAgentThreadModelChoices(config: unknown): ModelChoices {
  return readModelChoices(
    readRecordOrNull(config)?.[AGENT_THREAD_MODEL_CHOICES_CONFIG_KEY],
  );
}
