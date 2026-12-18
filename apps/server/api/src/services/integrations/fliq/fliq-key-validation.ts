import { traced } from '@libs/tracing/traced';
import { z } from 'zod';

export const FLIQ_API_URL = 'https://api.letsfliq.com/api/v3';
const printableKey = /^[!-~]+$/;

export function hasFliqCredentialBinding(request: {
  apiKeyOverride?: string;
  byokProvider?: string;
}): boolean {
  if (request.byokProvider === 'fliq')
    return Boolean(request.apiKeyOverride?.trim());
  return request.apiKeyOverride === undefined && !request.byokProvider;
}

/**
 * Fliq documents no account or balance endpoint, so a key is checked by reading
 * a task id that expired long ago, which generates nothing. Per
 * letsfliq.com/docs (read 2026-12-18) a working key gets 404 ResourceNotFound
 * and a bad one 401 AuthenticationError, so only the first counts as valid.
 */
const expiredTask = z.object({
  error: z.object({ code: z.literal('ResourceNotFound') }),
});

export const validateFliqKey = traced(
  'validateFliqKey',
  async (apiKey: string): Promise<{ isValid: boolean; error?: string }> => {
    if (!printableKey.test(apiKey))
      return { error: 'A Fliq API key is required', isValid: false };
    const response = await fetch(
      `${FLIQ_API_URL}/contents/generations/tasks/cgt-20000101000000-00000`,
      {
        headers: { Authorization: `Bearer ${apiKey}` },
        redirect: 'error',
        signal: AbortSignal.timeout(15_000),
      },
    );
    if (
      response.status === 404 &&
      expiredTask.safeParse(await response.json()).success
    )
      return { isValid: true };
    return { error: 'Fliq could not verify the API key', isValid: false };
  },
);
