import { HttpException, HttpStatus } from '@nestjs/common';

export function artifactNotFound(label: string, id: string): HttpException {
  return new HttpException(
    {
      detail: `${label} with identifier '${id}' was not found in the authorized scope.`,
      source: { parameter: id },
      title: 'Resource Not Found',
    },
    HttpStatus.NOT_FOUND,
  );
}

/**
 * A generated output whose render failed is not a produced or reusable
 * artifact, even when a reference to it was stored while it was still queued.
 */
export function artifactOutputFailed(id: string): HttpException {
  return new HttpException(
    {
      code: 'agent_artifact_output_failed',
      detail: `Ingredient '${id}' failed to render and is not a usable output.`,
      source: { parameter: id },
      title: 'Generated output failed',
    },
    HttpStatus.GONE,
  );
}

export function isArtifactOutputFailed(error: unknown): boolean {
  return (
    error instanceof HttpException && error.getStatus() === HttpStatus.GONE
  );
}

export function isArtifactNotFound(error: unknown): boolean {
  return (
    error instanceof HttpException && error.getStatus() === HttpStatus.NOT_FOUND
  );
}
