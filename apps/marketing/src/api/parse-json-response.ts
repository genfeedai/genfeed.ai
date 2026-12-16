/**
 * Reads a `fetch` response body as text and parses JSON safely.
 *
 * Returns `undefined` when the body is empty or truncated/malformed JSON
 * instead of throwing an unhandled `SyntaxError: Unexpected end of input`.
 * `undefined` is unambiguous because valid JSON can never parse to `undefined`.
 */
export async function parseJsonResponse<T>(
  response: Response,
): Promise<T | undefined> {
  const text = await response.text();
  if (!text.trim()) {
    return undefined;
  }

  try {
    return JSON.parse(text) as T;
  } catch {
    return undefined;
  }
}
