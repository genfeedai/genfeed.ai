import { readHttpExceptionDetail } from '@api/helpers/utils/error-response/http-exception-detail.util';

/**
 * The reason a failed workflow step records. An HttpException with an object
 * body reports only its class name ("Http Exception"), which would reach the
 * run, Sentry and the agent turn as the whole failure. Its body names the cause.
 */
export function describeWorkflowStepError(error: unknown): string {
  return (
    readHttpExceptionDetail(error) ??
    (error instanceof Error ? error.message : String(error))
  );
}
