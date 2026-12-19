import { CONNECTORS_MODAL_PARAM } from './connectors-modal.constant';
import { SETTINGS_MODAL_PARAM } from './settings-modal.constant';
import { WORKFLOW_CANVAS_MODAL_PARAM } from './workflow-canvas-modal.constant';

/** The query parameter that holds the agent result open over the conversation. */
export const AGENT_RESULT_MODAL_PARAM = 'result';

const AGENT_RESULT_KINDS = ['analytics', 'media', 'post', 'trends'] as const;

export type AgentResultKind = (typeof AGENT_RESULT_KINDS)[number];

/** The periods the agent reports on, which are the ids of `analytics`. */
export const AGENT_RESULT_ANALYTICS_DAYS: Readonly<Record<string, number>> = {
  '7d': 7,
  '30d': 30,
  '90d': 90,
};

/** One result of the agent, written as `<kind>:<id>` in the URL. */
export interface AgentResultTarget {
  id: string;
  kind: AgentResultKind;
}

const SAFE_RESULT_ID_PATTERN = /^[A-Za-z0-9_-]{1,200}$/;

/** The result a parameter value names, or `null` when it names none. */
export function parseAgentResultTarget(
  value: string | null | undefined,
): AgentResultTarget | null {
  const [kind, id, ...rest] = (value ?? '').split(':');
  const knownKind = AGENT_RESULT_KINDS.find((known) => known === kind);
  if (!knownKind || rest.length > 0 || !SAFE_RESULT_ID_PATTERN.test(id ?? '')) {
    return null;
  }
  if (
    knownKind === 'analytics' &&
    !Object.keys(AGENT_RESULT_ANALYTICS_DAYS).includes(id)
  ) {
    return null;
  }

  return { id, kind: knownKind };
}

/**
 * The same page and query with the result open over it, or closed. One modal
 * at a time, so opening a result closes Settings, Connectors and the canvas.
 */
export function buildAgentResultModalHref(
  pathname: string,
  searchString: string,
  target: AgentResultTarget | null,
): string {
  const params = new URLSearchParams(searchString);
  if (target) {
    params.delete(CONNECTORS_MODAL_PARAM);
    params.delete(SETTINGS_MODAL_PARAM);
    params.delete(WORKFLOW_CANVAS_MODAL_PARAM);
    params.set(AGENT_RESULT_MODAL_PARAM, `${target.kind}:${target.id}`);
  } else {
    params.delete(AGENT_RESULT_MODAL_PARAM);
  }
  const query = params.toString();

  return query ? `${pathname}?${query}` : pathname;
}
