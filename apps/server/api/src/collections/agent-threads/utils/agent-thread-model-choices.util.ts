import {
  type ModelChoices,
  readModelChoices,
} from '@genfeedai/contracts/constants';
import { readRecordOrNull } from '@genfeedai/utils/data/extract.util';

/** Key inside `AgentThread.config` that stores what was picked per type. */
export const AGENT_THREAD_MODEL_CHOICES_CONFIG_KEY = 'modelChoices';

/** What this conversation makes each type with. A type left out is on Auto. */
export function readAgentThreadModelChoices(config: unknown): ModelChoices {
  return readModelChoices(
    readRecordOrNull(config)?.[AGENT_THREAD_MODEL_CHOICES_CONFIG_KEY],
  );
}
