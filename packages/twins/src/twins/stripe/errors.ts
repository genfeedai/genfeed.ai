export interface StripeErrorBody {
  error: {
    type: string;
    code?: string;
    message: string;
    param?: string;
    decline_code?: string;
  };
}

export class StripeApiError extends Error {
  constructor(
    readonly status: number,
    readonly body: StripeErrorBody,
  ) {
    super(body.error.message);
  }
}

export function missingResource(kind: string, id: string): StripeApiError {
  return new StripeApiError(404, {
    error: {
      code: 'resource_missing',
      message: `No such ${kind}: '${id}'`,
      param: kind,
      type: 'invalid_request_error',
    },
  });
}

export function invalidRequest(
  message: string,
  param?: string,
): StripeApiError {
  return new StripeApiError(400, {
    error: { message, param, type: 'invalid_request_error' },
  });
}
