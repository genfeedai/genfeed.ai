import type { ManagedInferenceProvider } from '@api/endpoints/v1/managed-inference/dto/managed-inference-request.dto';
import type { ActivitySource, ByokProvider } from '@genfeedai/contracts';

export interface SkillTextCharge {
  description: string;
  /** Every model the work can call. */
  models: string[];
  source: ActivitySource;
}

export interface SkillImageCharge {
  height: number;
  input: Record<string, unknown>;
  model: string;
  provider: ManagedInferenceProvider;
  usesOwnKey: boolean;
  width: number;
}

/** One image call: what it is priced on and how it is made. */
export interface SkillImageRequest
  extends Omit<SkillImageCharge, 'usesOwnKey'> {
  byokProvider: ByokProvider;
  generate: (apiKey?: string) => Promise<string>;
}
