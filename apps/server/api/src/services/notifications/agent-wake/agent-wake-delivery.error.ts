/** A wake the member's agent did not accept. */
export class AgentWakeDeliveryError extends Error {
  constructor(
    message: string,
    readonly retryable: boolean,
  ) {
    super(message);
    this.name = 'AgentWakeDeliveryError';
  }
}
