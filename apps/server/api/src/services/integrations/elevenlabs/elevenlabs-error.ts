/** A refused ElevenLabs request, with the status and body it was refused with. */
export class ElevenLabsError extends Error {
  readonly statusCode?: number;
  readonly body?: unknown;

  constructor(failure: {
    body?: unknown;
    message: string;
    statusCode?: number;
  }) {
    super(
      [
        failure.message,
        ...(failure.statusCode === undefined
          ? []
          : [`Status code: ${failure.statusCode}`]),
        ...(failure.body === undefined
          ? []
          : [`Body: ${JSON.stringify(failure.body, undefined, 2)}`]),
      ].join('\n'),
    );
    this.name = 'ElevenLabsError';
    this.statusCode = failure.statusCode;
    this.body = failure.body;
  }
}
