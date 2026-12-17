import { IngredientStatus } from '@genfeedai/contracts';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useMobileAuth } from '@/contexts/auth-context';
import { ApiRequestError } from '@/services/api/base-http.service';
import {
  type CreateImageInput,
  ingredientsService,
  type LibraryItem,
} from '@/services/api/ingredients.service';
import { loadRequestScope } from '@/services/api/request-scope';

export const IMAGE_POLL_INTERVAL_MS = 3_000;
/** About five minutes of checking before the Library takes over. */
export const IMAGE_POLL_ATTEMPTS = 100;

export type ImageGenerationState =
  | { phase: 'idle' | 'starting' | 'unconfirmed' }
  | { imageId: string; phase: 'delayed' | 'generating' }
  | { imageId: string; item: LibraryItem; phase: 'ready' }
  | { message: string; phase: 'failed' };

const READY_STATUSES = new Set<string>([
  IngredientStatus.GENERATED,
  IngredientStatus.UPLOADED,
  IngredientStatus.VALIDATED,
]);

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** A refusal that asking again will not change. */
function isPermanentRefusal(error: unknown): boolean {
  return (
    error instanceof ApiRequestError &&
    error.status >= 400 &&
    error.status < 500 &&
    error.status !== 401 &&
    error.status !== 429
  );
}

function errorMessage(error: unknown): string {
  return error instanceof Error
    ? error.message
    : 'The image could not be started.';
}

export function useImageGeneration() {
  const { getToken } = useMobileAuth();
  const [state, setState] = useState<ImageGenerationState>({ phase: 'idle' });
  const isMountedRef = useRef(true);
  const isRunningRef = useRef(false);

  // use-effect-audit: ignore stops polling when the screen goes away
  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  const start = useCallback(
    async (input: CreateImageInput): Promise<string | null> => {
      try {
        const token = await getToken();
        if (!token) {
          throw new Error('Sign in again to continue.');
        }
        const scope = await loadRequestScope(token);

        try {
          return await ingredientsService.createImage(token, scope, input);
        } catch (error) {
          if (error instanceof ApiRequestError && error.status < 500) {
            throw error;
          }
          // The request may have been accepted and charged before the answer
          // was lost, so this must not read as a clean failure.
          setState({ phase: 'unconfirmed' });
          return null;
        }
      } catch (error) {
        setState({ message: errorMessage(error), phase: 'failed' });
        return null;
      }
    },
    [getToken],
  );

  const readImage = useCallback(
    async (imageId: string): Promise<LibraryItem | null> => {
      const token = await getToken();
      if (!token) {
        return null;
      }
      const scope = await loadRequestScope(token);
      const { data } = await ingredientsService.findOne(
        token,
        scope,
        imageId,
        'image',
      );
      return data.kind === 'media' ? data.item : null;
    },
    [getToken],
  );

  const follow = useCallback(
    async (imageId: string): Promise<void> => {
      for (let attempt = 0; attempt < IMAGE_POLL_ATTEMPTS; attempt += 1) {
        await wait(IMAGE_POLL_INTERVAL_MS);
        if (!isMountedRef.current) {
          return;
        }

        try {
          const item = await readImage(imageId);
          if (item?.status && READY_STATUSES.has(item.status)) {
            setState({ imageId, item, phase: 'ready' });
            return;
          }
          if (item?.status === IngredientStatus.FAILED) {
            setState({
              message: 'The image could not be generated. Try another prompt.',
              phase: 'failed',
            });
            return;
          }
        } catch (error) {
          if (isPermanentRefusal(error)) {
            break;
          }
        }
      }

      setState({ imageId, phase: 'delayed' });
    },
    [readImage],
  );

  const generate = useCallback(
    async (input: CreateImageInput): Promise<void> => {
      if (isRunningRef.current) {
        return;
      }

      isRunningRef.current = true;
      setState({ phase: 'starting' });
      try {
        const imageId = await start(input);
        if (imageId) {
          setState({ imageId, phase: 'generating' });
          await follow(imageId);
        }
      } finally {
        isRunningRef.current = false;
      }
    },
    [follow, start],
  );

  return {
    generate,
    isBusy: state.phase === 'starting' || state.phase === 'generating',
    state,
  };
}
