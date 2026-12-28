import type { ScriptCheck } from '@genfeedai/contracts/interfaces';

export interface ScriptGenerationRequest {
  brandId: string;
  durationSeconds?: number;
  instructions?: string;
  model?: string;
  organizationId: string;
  platform?: string;
  topic: string;
  userId: string;
}

export interface GeneratedScript {
  /** Absent while scripts are only observed. */
  check?: ScriptCheck;
  content: string;
  model: string;
  notice?: string;
}
