import type { GenerationAdDialogueReceipt } from '@genfeedai/contracts/interfaces';
import { readJsonRecord } from '@serializers/helpers/serializable-document.helper';

type OutputRecord = Record<string, unknown>;

/**
 * Outputs made while the speech of an ad was compared with its script on its
 * own can be stored as `pending`. That comparison never comes any more, so they
 * are returned as not checked. Follows the outputs nested in a record as far as
 * the serializer config does, and returns the same value when nothing changes.
 */
export function withoutPendingAdDialogue(
  value: unknown,
  config: Record<string, unknown>,
): unknown {
  if (Array.isArray(value)) {
    const items = value.map((item) => withoutPendingAdDialogue(item, config));
    return items.some((item, index) => item !== value[index]) ? items : value;
  }
  if (typeof value !== 'object' || value === null) return value;

  const record = value as OutputRecord;
  const changes: OutputRecord = {};
  const harness = readJsonRecord(record.generationHarness);
  const { script, status } = readJsonRecord(harness.adDialogue);
  if (status === 'pending')
    changes.generationHarness = {
      ...harness,
      adDialogue: {
        reasonCode: 'not_requested',
        script: String(script ?? ''),
        status: 'not_checked',
      } satisfies GenerationAdDialogueReceipt,
    };
  for (const [key, relation] of Object.entries(config)) {
    if (!record[key] || typeof record[key] !== 'object') continue;
    const nested = withoutPendingAdDialogue(
      record[key],
      readJsonRecord(relation),
    );
    if (nested !== record[key]) changes[key] = nested;
  }
  return Object.keys(changes).length > 0 ? { ...record, ...changes } : value;
}
