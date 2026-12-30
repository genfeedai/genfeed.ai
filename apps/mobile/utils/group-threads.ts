import {
  type AgentThread,
  threadIsWorking,
  threadNeedsInput,
} from '@/services/api/threads';

export interface ThreadGroups {
  needsYou: AgentThread[];
  readyForReview: AgentThread[];
  recent: AgentThread[];
  snoozed: AgentThread[];
  working: AgentThread[];
}

export function matchesSearch(thread: AgentThread, search: string): boolean {
  const term = search.trim().toLocaleLowerCase();
  return (
    !term ||
    [thread.title, thread.lastAssistantPreview].some((text) =>
      text?.toLocaleLowerCase().includes(term),
    )
  );
}

/**
 * What needs the person comes first, in the order the web uses. Each group
 * keeps the order it came in, newest first.
 */
export function groupThreads(
  threads: AgentThread[],
  snoozed: ReadonlySet<string>,
): ThreadGroups {
  const groups: ThreadGroups = {
    needsYou: [],
    readyForReview: [],
    recent: [],
    snoozed: [],
    working: [],
  };
  for (const thread of threads) {
    if (threadNeedsInput(thread)) groups.needsYou.push(thread);
    else if (threadIsWorking(thread))
      groups[snoozed.has(thread.id) ? 'snoozed' : 'working'].push(thread);
    else if (thread.attentionState === 'updated')
      groups.readyForReview.push(thread);
    else groups.recent.push(thread);
  }
  return groups;
}
