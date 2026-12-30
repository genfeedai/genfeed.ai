import { randomUUID } from 'expo-crypto';
import { useCallback, useRef, useState } from 'react';
import { useMobileAuth } from '@/contexts/auth-context';
import { useAsyncItem, useRequestSignal } from '@/hooks/use-async-data';
import {
  fetchThreadMessages,
  fetchThreadRun,
  pressCard,
  startTurn,
  type ThreadMessage,
  type ThreadQuestion,
  type ThreadRun,
} from '@/services/api/threads';

const POLL_MS = 1_500;
/** About ten minutes. Counted in polls, as iOS pauses the app in background. */
const MAX_POLLS = 400;
const MAX_FAILED_POLLS = 5;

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
  const [cardStates, setCardStates] = useState<ThreadRun['cardStates']>({});
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [isWorking, setIsWorking] = useState(false);
  const threadId = useRef(initialThreadId);
  /** The same id, for the screen: a new thread gets one with its first turn. */
  const [openThreadId, setOpenThreadId] = useState(initialThreadId);
  /** Aborted when the thread closes. */
  const getLifetime = useRequestSignal('share');
  /** The run last seen in the thread, to tell a newer one from an older. */
  const lastRunId = useRef<string | null>(null);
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
    async (id: string, startedRunId: string, known: Set<string>) => {
      const signal = getLifetime();
      let runId = startedRunId;
      const earlierRunId = lastRunId.current;
      let failures = 0;
      let token: string | null = null;
      setIsWorking(true);
      try {
        for (let poll = 0; poll < MAX_POLLS; poll += 1) {
          await new Promise((resolve) => setTimeout(resolve, POLL_MS));
          if (signal.aborted) return;
          try {
            token ??= await requireToken();
            // The run is read first: once it is over, its reply is stored.
            const run = await fetchThreadRun(token, id);
            const next = await fetchThreadMessages(token, id);
            if (signal.aborted) return;
            failures = 0;
            show(next.data, known);
            setCardStates(run.cardStates);
            const hasReply = next.data.some(
              (m) =>
                !m.mine &&
                (m.runId
                  ? m.runId === runId
                  : // Replies written without a model do not name their run.
                    run.runId === runId && !known.has(m.id)),
            );
            // A queued run may still show the one before it. Any other run
            // started later, on another device, and has taken over.
            if (
              run.runId &&
              run.runId !== runId &&
              run.runId !== earlierRunId &&
              !hasReply
            ) {
              runId = run.runId;
            }
            lastRunId.current = run.runId;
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
        if (!signal.aborted) {
          setError(
            'Your message was sent, but the reply could not be loaded. Open the thread again.',
          );
        }
      } finally {
        if (!signal.aborted) setIsWorking(false);
      }
    },
    [getLifetime, requireToken, show],
  );

  const open = useCallback(
    async (token: string, id: string, signal?: AbortSignal) => {
      // The run is read first: once it is over, its reply is stored.
      const run = await fetchThreadRun(token, id);
      const history = await fetchThreadMessages(token, id);
      lastRunId.current = run.runId;
      if (!signal?.aborted) {
        setMessages(history.data);
        setQuestion(run.question);
        setCardStates(run.cardStates);
        setError(run.error ?? '');
        if (run.isWorking && run.runId) {
          void follow(id, run.runId, new Set(history.data.map((m) => m.id)));
        }
      }
      return history;
    },
    [follow],
  );
  const { error: loadError, refetch: load } = useAsyncItem(
    open,
    initialThreadId,
    'messages',
  );

  /** Resolves to false when the message never reached the thread. */
  async function send(content: string): Promise<boolean> {
    const signal = getLifetime();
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
      setOpenThreadId(turn.threadId);
      if (!signal.aborted) void follow(turn.threadId, turn.executionId, known);
      return true;
    } catch (cause) {
      failedSend.current = { content, id };
      setSent(null);
      setQuestion(question);
      setIsWorking(false);
      setError(
        cause instanceof Error ? cause.message : 'Could not send message.',
      );
      return false;
    }
  }

  /** Presses a card's button. Its result is written into the thread. */
  async function press(
    action: string,
    payload: Record<string, unknown>,
  ): Promise<void> {
    const id = threadId.current;
    if (!id || isWorking) return;
    const signal = getLifetime();
    const known = new Set(messages?.map((m) => m.id));
    setError('');
    setNotice('');
    setIsWorking(true);
    try {
      const run = await pressCard(await requireToken(), id, action, payload);
      if (!signal.aborted) void follow(id, run.executionId, known);
    } catch (cause) {
      if (signal.aborted) return;
      setIsWorking(false);
      setError(
        cause instanceof Error ? cause.message : 'That did not go through.',
      );
    }
  }

  return {
    cardStates,
    error,
    isWorking,
    load,
    loadError: loadError?.message ?? '',
    messages: messages && (sent ? [...messages, sent] : messages),
    notice,
    press,
    question,
    send,
    threadId: openThreadId,
  };
}
