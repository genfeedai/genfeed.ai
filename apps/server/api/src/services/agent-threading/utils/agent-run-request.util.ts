import {
  type GenerationEntryChannel,
  parseGenerationEntry,
} from '@genfeedai/contracts/interfaces/content/generation-entry.interface';
import { readRecordOrNull } from '@genfeedai/utils/data/extract.util';

/** What a stored run was asked under, from its execution's `result`. */
export function readAgentRunRequest(result: unknown): {
  brandId: string | undefined;
  channel: GenerationEntryChannel | undefined;
} {
  const inputValues = readRecordOrNull(readRecordOrNull(result)?.inputValues);
  const request = readRecordOrNull(inputValues?.request);
  return {
    brandId: typeof request?.brandId === 'string' ? request.brandId : undefined,
    channel: parseGenerationEntry(request?.generationEntry)?.channel,
  };
}
