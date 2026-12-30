import { randomUUID } from 'expo-crypto';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useMobileAuth } from '@/contexts/auth-context';
import {
  fetchThreadMessages,
  fetchThreadRun,
  startTurn,
  type ThreadMessage,
  type ThreadQuestion,
} from '@/services/api/threads';

const POLL_MS = 1_500;
/** About ten minutes. Counted in polls, as iOS pauses the app in background. */
const MAX_POLLS = 400;
const MAX_FAILED_POLLS = 5;

function errorMessage(cause: unknown, fallback: string): string {
  return cause instanceof Error ? cause.message : fallback;
}

/**
 * One thread's messages, and the run that is writing the next one. The API
 * only queues a turn, so the reply is read from the thread until the run ends.
 */
export function useConversation(initialThreadId: string | null) {
  const { getToken } = useMobileAuth();
  const [messages, setMessages] = useState<ThreadMessage[] | null>(
    initialThreadId ? null : [],
  );
  const [sent, setSent] = useState<ThreadMessage | null>(null);
  const [question, setQuestion] = useState<ThreadQuestion | null>(null);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [loadError, setLoadError] = useState('');
  const [isWorking, setIsWorking] = useState(false);
  const threadId = useRef(initialThreadId);
  const lifetime = useRef<AbortController | null>(null);
  const failedSend = useRef<{ content: string; id: string } | null>(null);

  const requireToken = useCallback(async () => {
    const token = await getToken();
    if (!token) throw new Error('Sign in again to continue.');
    return token;
  }, [getToken]);

  const show = useCallback((next: ThreadMessage[], known: Set<string>) => {
    setMessages(next);
    // The thread has the message now, so its local copy goes.
    setSent((local) =>
      local &&
      next.some((m) => m.mine && !known.has(m.id) && m.text === local.text)
        ? null
        : local,
    );
  }, []);

  const follow = useCallback(
    async (id: string, runId: string, known: Set<string>) => {
      const signal = lifetime.current?.signal;
      let failures = 0;
      let token: string | null = null;
      setIsWorking(true);
      try {
        for (let poll = 0; poll < MAX_POLLS; poll += 1) {
          await new Promise((resolve) => setTimeout(resolve, POLL_MS));
          if (signal?.aborted) return;
          try {
            token ??= await requireToken();
            // The run is read first: once it is over, its reply is stored.
            const run = await fetchThreadRun(token, id);
            const next = await fetchThreadMessages(token, id);
            if (signal?.aborted) return;
            failures = 0;
            show(next.data, known);
            const hasReply = next.data.some(
              (m) => !m.mine && m.runId === runId,
            );
            // Another run may have taken the thread over since.
            const isOver = run.runId === runId ? !run.isWorking : hasReply;
            if (!isOver) continue;
            if (run.runId === runId) {
              setQuestion(run.question);
              setError(run.error ?? '');
              if (!hasReply && !run.question && !run.error) {
                setNotice(
                  'Done. The app can’t show this reply yet. Open the thread on the web to see it.',
                );
              }
            }
            return;
          } catch (cause) {
            // The token may have expired, or the connection dropped for a bit.
            token = null;
            failures += 1;
            if (failures === MAX_FAILED_POLLS) throw cause;
          }
        }
        setNotice('Still working. Open the thread again later for the reply.');
      } catch {
        if (!signal?.aborted) {
          setError(
            'Your message was sent, but the reply could not be loaded. Open the thread again.',
          );
        }
      } finally {
        if (!signal?.aborted) setIsWorking(false);
      }
    },
    [requireToken, show],
  );

  const load = useCallback(async () => {
    const id = threadId.current;
    if (!id) return;
    const signal = lifetime.current?.signal;
    setLoadError('');
    try {
      const token = await requireToken();
      const [history, run] = await Promise.all([
        fetchThreadMessages(token, id),
        fetchThreadRun(token, id),
      ]);
      if (signal?.aborted) return;
      setMessages(history.data);
      setQuestion(run.question);
      if (run.isWorking && run.runId) {
        void follow(id, run.runId, new Set(history.data.map((m) => m.id)));
      }
    } catch (cause) {
      if (!signal?.aborted) {
        setLoadError(errorMessage(cause, 'The messages could not be loaded.'));
      }
    }
  }, [follow, requireToken]);

  // use-effect-audit: ignore loads the thread on mount and stops on unmount
  useEffect(() => {
    const controller = new AbortController();
    lifetime.current = controller;
    void load();
    return () => controller.abort();
  }, [load]);

  /** Resolves to false when the message never reached the thread. */
  async function send(content: string): Promise<boolean> {
    const signal = lifetime.current?.signal;
    // The same id again if the last try failed: it may have arrived after all.
    const id =
      failedSend.current?.content === content
        ? failedSend.current.id
        : randomUUID();
    const known = new Set(messages?.map((m) => m.id));
    setError('');
    setNotice('');
    setQuestion(null);
    setSent({ id, mine: true, text: content });
    setIsWorking(true);
    try {
      const turn = await startTurn(
        await requireToken(),
        threadId.current,
        content,
        id,
      );
      failedSend.current = null;
      threadId.current = turn.threadId;
      if (!signal?.aborted) void follow(turn.threadId, turn.executionId, known);
      return true;
    } catch (cause) {
      failedSend.current = { content, id };
      setSent(null);
      setQuestion(question);
      setIsWorking(false);
      setError(errorMessage(cause, 'Could not send message.'));
      return false;
    }
  }

  return {
    error,
    isWorking,
    load,
    loadError,
    messages: messages && (sent ? [...messages, sent] : messages),
    notice,
    question,
    send,
  };
}
