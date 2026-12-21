import { isRecord } from '@genfeedai/utils/data/extract.util';

export interface McpToolFieldError {
  field: string;
  message: string;
}

function constraintMessage(constraints: unknown): string | undefined {
  if (!isRecord(constraints)) return undefined;
  const messages = Object.values(constraints).filter(
    (value): value is string => typeof value === 'string' && value.length > 0,
  );
  return messages.length > 0 ? messages.join('; ') : undefined;
}

/** Per-field messages from any validation error shape the API returns. */
export function readFieldErrors(value: unknown): McpToolFieldError[] {
  if (!Array.isArray(value)) return [];
  const errors: McpToolFieldError[] = [];
  for (const item of value) {
    if (!isRecord(item)) continue;
    if (typeof item.field === 'string' && typeof item.message === 'string') {
      errors.push({ field: item.field, message: item.message });
      continue;
    }
    const message = constraintMessage(item.constraints);
    if (typeof item.property === 'string' && message) {
      errors.push({ field: item.property, message });
      continue;
    }
    const pointer = isRecord(item.source) ? item.source.pointer : undefined;
    if (
      item.title === 'Validation failed' &&
      typeof pointer === 'string' &&
      pointer.startsWith('/') &&
      pointer.length > 1 &&
      typeof item.detail === 'string'
    ) {
      errors.push({ field: pointer.slice(1), message: item.detail });
    }
  }
  return errors;
}
