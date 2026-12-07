import type { StudioGenerationCostEstimate } from '@genfeedai/contracts/interfaces/studio/studio-playground.interface';
import { executeAgentTool } from '@/api/agent-tools';
import { GenfeedError } from '@/utils/errors';

const ESTIMATE_TYPES = ['image', 'image-edit', 'video', 'music', 'voice'] as const;

type EstimateType = (typeof ESTIMATE_TYPES)[number];

interface GenerationEstimateInput {
  aspectRatio?: string;
  brandId?: string;
  duration?: number;
  isAudioEnabled?: boolean;
  modelKey?: string;
  outputs?: number;
  prompt?: string;
  resolution?: string;
  text?: string;
  type: EstimateType;
  voiceId?: string;
}

export interface GenerationEstimateResult {
  balance: number | null;
  estimate: StudioGenerationCostEstimate;
}

export function parseEstimateType(value: string): EstimateType {
  const type = ESTIMATE_TYPES.find((candidate) => candidate === value);
  if (!type) {
    throw new GenfeedError(`Unknown type "${value}"`, `Use one of: ${ESTIMATE_TYPES.join(', ')}`);
  }
  return type;
}

/**
 * Reads the credit estimate the MCP `get_generation_options` returns, through
 * the same agent tool, so the CLI quotes exactly what an agent is quoted.
 * Nothing is charged or reserved.
 */
export async function readGenerationEstimate(
  input: GenerationEstimateInput
): Promise<GenerationEstimateResult> {
  const parameters = Object.fromEntries(
    Object.entries(input).filter(([, value]) => value !== undefined)
  );
  const result = await executeAgentTool('get_generation_options', parameters);
  const cost = result.data?.cost;
  if (!result.success || !isEstimateData(cost)) {
    throw new GenfeedError(result.error ?? 'The API returned no estimate');
  }
  return { balance: cost.balance, estimate: cost.estimate };
}

function isEstimateData(value: unknown): value is GenerationEstimateResult {
  return (
    typeof value === 'object' &&
    value !== null &&
    'estimate' in value &&
    typeof value.estimate === 'object' &&
    value.estimate !== null &&
    'balance' in value &&
    (value.balance === null || typeof value.balance === 'number')
  );
}
