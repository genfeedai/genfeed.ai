import type { ReportedTextUsage } from '@api/helpers/utils/text-pricing/text-pricing.util';

/** A text completion and the usage its provider reported, if any. */
export interface ReplicateTextCompletion {
  text: string;
  /** OpenRouter's reported charge and tokens; undefined for Replicate predictions. */
  usage?: ReportedTextUsage;
}
