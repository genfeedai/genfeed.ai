import type { Platform } from '@genfeedai/contracts';
import type { PostDraftGenerationResult } from '@genfeedai/contracts/interfaces';
import { randomUUID } from 'expo-crypto';
import { useCallback, useRef, useState } from 'react';
import { useAsyncAction } from '@/hooks/use-async-data';
import { ApiRequestError } from '@/services/api/base-http.service';
import { postsService } from '@/services/api/posts.service';
import { loadRequestScope } from '@/services/api/request-scope';

export interface PostDraftInput {
  platform: Platform;
  prompt: string;
}

interface UnsettledRequest extends PostDraftInput {
  brandId: string;
  requestKey: string;
}

/**
 * Whether the server may still be writing, or may already have written, the
 * draft. Asking again with the same key then returns that draft instead of
 * paying for a second one.
 */
function isUnsettled(error: unknown): boolean {
  if (!(error instanceof ApiRequestError)) {
    return true;
  }

  return (
    error.status === 504 || error.code === 'branded_generation_in_progress'
  );
}

const STOPPED_PREFIX = 'Branded generation stopped: ';

function readableError(error: unknown): unknown {
  if (!(error instanceof ApiRequestError)) {
    return new Error(
      'The connection dropped before the draft came back. Try again to pick it up; you will not be charged twice.',
    );
  }

  if (error.code === 'branded_generation_in_progress') {
    return new Error(
      'This draft is still being written. Try again in a moment to pick it up.',
    );
  }

  if (error.message.startsWith(STOPPED_PREFIX)) {
    const reason = error.message
      .slice(STOPPED_PREFIX.length)
      .replaceAll('_', ' ');
    return new Error(`The draft was stopped: ${reason}.`);
  }

  return error;
}

export function usePostDraft() {
  const { clearError, error, execute, isSubmitting } =
    useAsyncAction<PostDraftGenerationResult>();
  const [draft, setDraft] = useState<PostDraftGenerationResult | null>(null);
  const unsettledRef = useRef<UnsettledRequest | null>(null);

  const generate = useCallback(
    async (input: PostDraftInput) => {
      setDraft(null);
      const result = await execute(async (token) => {
        const { brandId } = await loadRequestScope(token);
        const previous = unsettledRef.current;
        const request =
          previous?.brandId === brandId &&
          previous.platform === input.platform &&
          previous.prompt === input.prompt
            ? previous
            : { ...input, brandId, requestKey: randomUUID() };
        unsettledRef.current = request;

        try {
          const created = await postsService.generateDraft(token, request);
          unsettledRef.current = null;
          return created;
        } catch (requestError) {
          if (!isUnsettled(requestError)) {
            unsettledRef.current = null;
          }
          throw readableError(requestError);
        }
      }, 'The draft could not be written.');
      setDraft(result);
    },
    [execute],
  );

  return { clearError, draft, error, generate, isSubmitting };
}
