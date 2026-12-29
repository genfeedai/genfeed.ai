import { getDeserializer, type JsonApiDocument } from '@genfeedai/helpers';
import { isRecord } from '@genfeedai/utils/data/extract.util';

/** Whether a request body is a JSON:API document (`data.attributes`). */
export function isJsonApiBody(body: unknown): body is JsonApiDocument {
  return (
    isRecord(body) && isRecord(body.data) && isRecord(body.data.attributes)
  );
}

/**
 * The flat fields a handler receives, whichever way the caller wrote the body.
 * Anything that judges a request before the validation pipe runs must read the
 * same fields the handler will, so both go through here.
 */
export function normalizeRequestBody(body: unknown): unknown {
  if (!isJsonApiBody(body)) {
    return body;
  }
  try {
    return getDeserializer(body);
  } catch {
    return body;
  }
}
