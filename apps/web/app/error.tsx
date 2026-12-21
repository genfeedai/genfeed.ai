'use client';

import { ButtonVariant } from '@genfeedai/contracts';
import { getJsonApiErrorMessage } from '@services/core/json-api-error-message';
import { logger } from '@services/core/logger.service';
import { Button } from '@ui/primitives/button';
import { useEffect } from 'react';
import type { ErrorProps } from '@/props/ui/feedback/error.props';

export default function AppError({ error, reset }: ErrorProps) {
  // use-effect-audit: ignore reports the route error to the logger
  useEffect(() => {
    logger.error('Route segment error', {
      error,
      tags: {
        app: 'app',
        errorType: 'route-error',
        segment: 'root',
      },
    });
  }, [error]);

  return (
    <div
      // ui-guard-allow:overlay -- full-page error state that replaces the app shell, not a dismissible overlay
      className="fixed inset-0 flex items-center justify-center bg-card z-40"
      data-testid="error-boundary-fallback"
    >
      <div className="flex flex-col items-center justify-center p-8 max-w-2xl mx-auto">
        <h1 className="text-2xl font-semibold mb-4 text-center text-balance">
          Something went wrong
        </h1>
        <p className="text-base text-foreground/70 mb-6 text-center">
          {getJsonApiErrorMessage(error, 'An unexpected error occurred')}
        </p>
        <Button
          variant={ButtonVariant.DEFAULT}
          onClick={reset}
          aria-label="Try again"
        >
          Try Again
        </Button>
      </div>
    </div>
  );
}
