import { IngredientStatus } from '@genfeedai/contracts';
import { useCallback, useRef, useState } from 'react';
import { useMobileAuth } from '@/contexts/auth-context';
import { useRequestSignal } from '@/hooks/use-async-data';
import { ApiRequestError } from '@/services/api/base-http.service';
import {
  type CreateMediaInput,
  ingredientsService,
  type LibraryItem,
} from '@/services/api/ingredients.service';
import { loadRequestScope } from '@/services/api/request-scope';

export const MEDIA_POLL_INTERVAL_MS = 3_000;
/** About five minutes of checking before the Library takes over. */
export const MEDIA_POLL_ATTEMPTS = 100;

export type MediaGenerationState =
  | { phase: 'idle' | 'starting' | 'unconfirmed' }
  | { mediaId: string; phase: 'delayed' | 'generating' }
  | { mediaId: string; item: LibraryItem; phase: 'ready' }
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
    : 'The generation could not be started.';
}

export interface MediaJob {
  id: number;
  input: CreateMediaInput;
  state: MediaGenerationState;
}
type Update = (state: MediaGenerationState) => void;
export function useMediaGeneration() {
  const { getToken } = useMobileAuth();
  const [jobs, setJobs] = useState<MediaJob[]>([]);
  const pending = useRef(new Map<string, number>());
  const sequence = useRef(0);
  const getSession = useRequestSignal('share');
  const start = useCallback(
    async (
      input: CreateMediaInput,
      setState: Update,
      signal: AbortSignal,
    ): Promise<string | null> => {
      try {
        if (signal.aborted) return null;
        const token = await getToken().catch(() => null);
        if (!token) {
          throw new Error('Sign in again to continue.');
        }
        const scope = await loadRequestScope(token);
        if (signal.aborted) return null;

        try {
          return await ingredientsService.createMedia(token, scope, input);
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

  const readMedia = useCallback(
    async (
      token: string,
      mediaId: string,
      category: CreateMediaInput['category'],
    ): Promise<LibraryItem | null> => {
      const scope = await loadRequestScope(token);
      const { data } = await ingredientsService.findOne(
        token,
        scope,
        mediaId,
        category,
      );
      return data.kind === 'media' ? data.item : null;
    },
    [],
  );

  const follow = useCallback(
    async (
      mediaId: string,
      category: CreateMediaInput['category'],
      setState: Update,
      signal: AbortSignal,
    ): Promise<void> => {
      for (let attempt = 0; attempt < MEDIA_POLL_ATTEMPTS; attempt += 1) {
        await wait(MEDIA_POLL_INTERVAL_MS);
        // Signing out ends the session, and nobody is left to show it to.
        if (signal.aborted) return;
        const token = await getToken().catch(() => null);
        if (!token) {
          break;
        }

        try {
          const item = await readMedia(token, mediaId, category);
          if (item?.status && READY_STATUSES.has(item.status)) {
            setState({ mediaId, item, phase: 'ready' });
            return;
          }
          if (item?.status === IngredientStatus.FAILED) {
            setState({
              message: 'Generation failed. Try another prompt.',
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

      setState({ mediaId, phase: 'delayed' });
    },
    [getToken, readMedia],
  );

  function generate(input: CreateMediaInput) {
    const key = JSON.stringify([
      input.category,
      input.format,
      input.text.trim(),
    ]);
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
        const signal = getSession();
        const mediaId = await start(input, update, signal);
        if (mediaId && !signal.aborted) {
          update({ mediaId, phase: 'generating' });
          await follow(mediaId, input.category, update, signal);
        }
      } finally {
        pending.current.delete(key);
      }
    }
    void run();
    return id;
  }
  return { jobs, generate, getSession };
}
