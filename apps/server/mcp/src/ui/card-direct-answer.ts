import { record, text } from '@mcp/ui/card-urls';

/**
 * How long the card waits on the server. An approved batch takes a while to
 * schedule; past this the outcome is unknown, so the card says so instead of
 * answering a second time through the host.
 */
const DIRECT_ANSWER_TIMEOUT_MS = 10 * 60 * 1000;

/**
 * Answer an approval with the server itself (#13248), using the ticket the
 * pending result carried in `_meta`. The result is the tool result, refusals
 * included; undefined when there is no ticket or the server could not be
 * reached or turned the ticket away, so the card answers through the host.
 * Throws when the server took the answer but did not reply in time.
 */
export async function answerDirectly(
  ticket: unknown,
  answer: Record<string, unknown>,
  send: typeof fetch = fetch,
): Promise<unknown> {
  const url = text(record(ticket).url);
  const capability = text(record(ticket).capability);
  if (!url || !capability) return undefined;
  let response: Response;
  try {
    response = await send(url, {
      body: JSON.stringify({ ...answer, capability }),
      // A text body keeps this a simple request: no preflight.
      headers: { 'Content-Type': 'text/plain' },
      method: 'POST',
      signal: AbortSignal.timeout(DIRECT_ANSWER_TIMEOUT_MS),
    });
  } catch (error: unknown) {
    if (error instanceof DOMException && error.name === 'TimeoutError') {
      throw error;
    }
    return undefined;
  }
  // Every refusal of the ticket is a 401: the host can still answer.
  if (!response.ok) return undefined;
  // The server ran the answer: whatever it says, it is never sent again.
  const outcome: unknown = await response.json();
  if (typeof outcome !== 'object' || outcome === null) {
    throw new Error('The approval answer could not be read.');
  }
  return outcome;
}
