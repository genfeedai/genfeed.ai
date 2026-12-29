type ReplicateFetch = (
  input: Request | string,
  init?: RequestInit,
) => Promise<Response>;

/**
 * A `fetch` for Replicate's client that sends a write only once.
 *
 * When no answer arrives, the client sends the same request up to five more
 * times. Replicate may have accepted any of them, and each accepted one is
 * another paid run. The client passes the same `init` object on every attempt,
 * so a write that failed is answered with its first error. Reads may repeat.
 */
export function createSendOnceFetch(): ReplicateFetch {
  const failures = new WeakMap<RequestInit, { error: unknown }>();
  return async (input, init) => {
    if (!init || init.method === 'GET') return fetch(input, init);
    const failure = failures.get(init);
    if (failure) throw failure.error;
    try {
      return await fetch(input, init);
    } catch (error) {
      failures.set(init, { error });
      throw error;
    }
  };
}
