import type { McpReviewReleaseAction } from '@mcp/shared/interfaces/mcp-app.interface';
import type { ReleaseReviewHookOptions } from '@mcp/shared/interfaces/mcp-preview.interface';
import type { ReleaseReviewOutcome } from '@mcp/shared/interfaces/mcp-release-review.interface';
import {
  openReleaseIndexes,
  readReleaseReviewOutcome,
  readReleaseReviewReplay,
  releaseReviewCall,
  releaseReviewPrompt,
  releaseReviewSubject,
  releaseReviewTotal,
  withReleaseReviews,
} from '@mcp/ui/card-release-review';
import { record } from '@mcp/ui/card-urls';
import { useEffect, useMemo, useRef, useState } from 'react';

type Outcomes = Record<number, ReleaseReviewOutcome>;

function fill(indexes: readonly number[], outcome: ReleaseReviewOutcome) {
  return Object.fromEntries(
    indexes.map((index) => [index, outcome]),
  ) as Outcomes;
}

/** What the model hears after the card scheduled posts, so it never repeats them. */
function scheduledMessage(
  outcomes: Outcomes,
  indexes: readonly number[],
  total: number,
): string {
  const scheduled = indexes.filter((index) => outcomes[index] === 'scheduled');
  const changed = indexes.filter((index) => outcomes[index] === 'changed');
  const parts = [
    scheduled.length
      ? `I approved ${releaseReviewSubject(scheduled, total)} on the review card and Genfeed scheduled it. Do not schedule it again.`
      : '',
    changed.length
      ? `${releaseReviewSubject(changed, total)} changed after I reviewed it, so nothing was scheduled for it. Show me the review card again.`
      : '',
  ];
  return parts.filter(Boolean).join(' ');
}

/**
 * The review card of a release (#13003). Approve & schedule repeats the
 * reviewed call once, confirmed and fingerprinted, so the server runs it only
 * when nothing changed since; Request changes and Reject schedule nothing and
 * tell the model in the person's words.
 */
export function useReleaseReview({
  bridge,
  lockRef,
  result,
  setPending,
  view,
}: ReleaseReviewHookOptions) {
  const [outcomes, setOutcomes] = useState<Outcomes>({});
  const outcomesRef = useRef<Outcomes>({});
  const replay = useMemo(
    () => readReleaseReviewReplay(record(result)._meta),
    [result],
  );
  // biome-ignore lint/correctness/useExhaustiveDependencies: A new tool result starts a new review.
  useEffect(() => {
    outcomesRef.current = {};
    setOutcomes({});
  }, [result]);
  const reviewed = useMemo(
    () => (view?.isApproval ? withReleaseReviews(view, outcomes) : view),
    [view, outcomes],
  );

  function settle(next: Outcomes) {
    outcomesRef.current = { ...outcomesRef.current, ...next };
    setOutcomes(outcomesRef.current);
    bridge.resize();
  }

  function say(message: string): Promise<boolean> {
    return bridge
      .request('ui/message', {
        content: [{ text: message, type: 'text' }],
        role: 'user',
      })
      .then((sent) => !record(sent).isError)
      .catch(() => false);
  }

  function approve(
    action: McpReviewReleaseAction,
    indexes: number[],
    total: number,
  ) {
    if (!replay) {
      bridge.notify(
        'This card cannot schedule the post here. Tell your assistant you approve it in the chat instead.',
      );
      return;
    }
    lockRef.current = true;
    setPending('release-review');
    settle(fill(indexes, 'scheduling'));
    bridge
      .request(
        'tools/call',
        releaseReviewCall(replay, indexes, action.organization),
      )
      .then((answer) => {
        const read = readReleaseReviewOutcome(answer, indexes);
        settle(read);
        const message = scheduledMessage(read, indexes, total);
        if (message) void say(message);
      })
      .catch(() => {
        settle(fill(indexes, 'failed'));
        bridge.notify(
          'Genfeed could not schedule the post from the card. Nothing new was scheduled; try again or ask your assistant.',
        );
      })
      .finally(() => {
        lockRef.current = false;
        setPending('');
      });
  }

  function answer(
    decision: 'changes' | 'reject',
    indexes: number[],
    total: number,
  ) {
    const message = releaseReviewPrompt(
      decision,
      releaseReviewSubject(indexes, total),
    );
    lockRef.current = true;
    setPending('release-review');
    // Either answer leaves the posts unscheduled, whatever the host does next.
    settle(
      fill(indexes, decision === 'changes' ? 'changes_requested' : 'rejected'),
    );
    say(message)
      .then((isSent) => {
        if (!isSent) bridge.notify(`Tell your assistant: ${message}`);
      })
      .finally(() => {
        lockRef.current = false;
        setPending('');
      });
  }

  function review(action: McpReviewReleaseAction) {
    if (lockRef.current || !view) return;
    const total = releaseReviewTotal(view);
    const open = openReleaseIndexes(total, outcomesRef.current);
    const indexes = (action.indexes ?? open).filter((index) =>
      open.includes(index),
    );
    if (!indexes.length) return;
    if (action.decision === 'approve') approve(action, indexes, total);
    else answer(action.decision, indexes, total);
  }

  return { review, view: reviewed };
}
