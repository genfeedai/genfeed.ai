/**
 * fal accepted the request and then reported, or confirmed by cancelling it
 * while it was still queued, that it will never produce output. The outcome is
 * known and final, so the output can be failed and its credit hold released at
 * once, unlike a wait that simply ran out while the request kept running.
 */
export class FalRequestFailedError extends Error {
  readonly endpoint: string;
  readonly requestId: string;

  constructor(endpoint: string, requestId: string, reason: string) {
    super(`fal.ai request ${requestId} on ${endpoint} ${reason}`);
    this.name = FalRequestFailedError.name;
    this.endpoint = endpoint;
    this.requestId = requestId;
  }
}
