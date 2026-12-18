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

export interface ImageJob {
  id: number;
  input: CreateImageInput;
  state: ImageGenerationState;
}
type Update = (state: ImageGenerationState) => void;
export function useImageGeneration() {
  const { getToken } = useMobileAuth();
  const [jobs, setJobs] = useState<ImageJob[]>([]);
  const pending = useRef(new Map<string, number>());
  const sequence = useRef(0);
  const mounted = useRef(true);
  // use-effect-audit: ignore stop polling when this account leaves the tab navigator
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const start = useCallback(
    async (
      input: CreateImageInput,
      setState: Update,
    ): Promise<string | null> => {
      try {
        if (!mounted.current) return null;
        const token = await getToken().catch(() => null);
        if (!token) {
          throw new Error('Sign in again to continue.');
        }
        const scope = await loadRequestScope(token);
        if (!mounted.current) return null;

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
    async (token: string, imageId: string): Promise<LibraryItem | null> => {
      const scope = await loadRequestScope(token);
      const { data } = await ingredientsService.findOne(
        token,
        scope,
        imageId,
        'image',
      );
      return data.kind === 'media' ? data.item : null;
    },
    [],
  );

  const follow = useCallback(
    async (imageId: string, setState: Update): Promise<void> => {
      for (let attempt = 0; attempt < IMAGE_POLL_ATTEMPTS; attempt += 1) {
        await wait(IMAGE_POLL_INTERVAL_MS);
        // Signing out ends the session, and nobody is left to show it to.
        if (!mounted.current) return;
        const token = await getToken().catch(() => null);
        if (!token) {
          break;
        }

        try {
          const item = await readImage(token, imageId);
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
    [getToken, readImage],
  );

  function generate(input: CreateImageInput) {
    const key = JSON.stringify([input.format, input.text.trim()]);
    const existing = pending.current.get(key);
    if (existing !== undefined) return existing;
    const id = ++sequence.current;
    pending.current.set(key, id);
    setJobs((old) => [{ id, input, state: { phase: 'starting' } }, ...old]);
    const update: Update = (state) =>
      setJobs((old) =>
        old.map((job) => (job.id === id ? { ...job, state } : job)),
      );
    async function run() {
      try {
        const imageId = await start(input, update);
        if (imageId && mounted.current) {
          update({ imageId, phase: 'generating' });
          await follow(imageId, update);
        }
      } finally {
        pending.current.delete(key);
      }
    }
    void run();
    return id;
  }
  return { jobs, generate };
}
