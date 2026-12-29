import { readHttpExceptionDetail } from '@api/helpers/utils/error-response/http-exception-detail.util';
import { HttpException, HttpStatus } from '@nestjs/common';

export class PersistedVideoGenerationException extends HttpException {
  public readonly persistedVideoIngredientIds: readonly string[];

  private constructor(
    error: unknown,
    ids: readonly string[],
    /** The provider can no longer finish any of these jobs. */
    public readonly isFailureConfirmed: boolean,
  ) {
    super(
      error instanceof HttpException
        ? error.getResponse()
        : {
            title: 'Internal Server Error',
            detail: 'An unexpected error occurred',
          },
      error instanceof HttpException
        ? error.getStatus()
        : HttpStatus.INTERNAL_SERVER_ERROR,
      { cause: error },
    );
    if (error instanceof HttpException) this.name = error.name;
    // The redacted response is what a client sees. `message` is read only by
    // logs, Sentry and the agent turn's "Nodes failed: <node>: <message>"
    // string, where Nest's default (the class name) hid every cause.
    const detail = readHttpExceptionDetail(error);
    if (detail) this.message = detail;
    this.persistedVideoIngredientIds = Object.freeze([...ids]);
  }

  static from(
    error: unknown,
    ids: readonly string[],
    isFailureConfirmed = false,
  ): unknown {
    if (error instanceof PersistedVideoGenerationException) return error;
    if (
      !Array.isArray(ids) ||
      ids.length < 1 ||
      ids.length > 4 ||
      new Set(ids).size !== ids.length ||
      ids.some(
        (id) =>
          typeof id !== 'string' ||
          id.length < 1 ||
          id.length > 128 ||
          id.trim() !== id ||
          [...id].some((character) => {
            const code = character.charCodeAt(0);
            return code < 32 || (code >= 127 && code <= 159);
          }),
      )
    )
      return error;
    return new PersistedVideoGenerationException(
      error,
      ids,
      isFailureConfirmed,
    );
  }
}

/** The ids of the video jobs a failed generation left behind, if any. */
export function readPersistedVideoIngredientIds(
  error: unknown,
): readonly string[] {
  return error instanceof PersistedVideoGenerationException
    ? error.persistedVideoIngredientIds
    : [];
}
